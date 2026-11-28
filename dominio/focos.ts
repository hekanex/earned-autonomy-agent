/**
 * Los focos de calor en la base: la carga diaria desde INPE y la consulta directa. La consulta es la implementación de
 * `consultar_focos` y también el oráculo que juzga al agente: toda pregunta tiene una sola respuesta correcta acá.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Base } from '../base/postgres.js';
import type { ConsultaFocos, Lugar, ResultadoConsultaFocos } from '../herramientas/consultar-focos.js';
import { archivoDelDia, bajarDia, focosDeBolivia, type FocoInpe } from './inpe.js';

export interface ResultadoCarga {
  fecha: string;
  estado: 'cargada' | 'sin_cambios' | 'sin_archivo';
  filas: number;
}

/** Baja el archivo de un día y lo guarda si cambió. El del día en curso crece: cada versión nueva es una carga nueva. */
export async function cargarDia(
  base: Base,
  fecha: string,
  bajar: (fecha: string) => Promise<string | null> = bajarDia,
): Promise<ResultadoCarga> {
  const csv = await bajar(fecha);
  if (csv === null) return { fecha, estado: 'sin_archivo', filas: 0 };
  const hash = createHash('sha256').update(csv).digest('hex');
  const ya = await base.query('SELECT 1 FROM cargas WHERE fecha = $1 AND hash = $2', [fecha, hash]);
  if (ya.rowCount) return { fecha, estado: 'sin_cambios', filas: 0 };

  const focos = [...new Map(focosDeBolivia(csv).map((f) => [f.id, f])).values()];
  const cliente = await base.connect();
  try {
    await cliente.query('BEGIN');
    const { rows } = await cliente.query<{ id: number }>(
      `INSERT INTO cargas (fecha, archivo, filas_bolivia, hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (fecha, hash) DO NOTHING RETURNING id`,
      [fecha, archivoDelDia(fecha), focos.length, hash],
    );
    const cargaId = rows[0]?.id;
    if (cargaId === undefined) {
      await cliente.query('ROLLBACK'); // la misma versión entró en paralelo
      return { fecha, estado: 'sin_cambios', filas: 0 };
    }
    for (let i = 0; i < focos.length; i += LOTE) await insertar(cliente, fecha, cargaId, focos.slice(i, i + LOTE));
    await cliente.query('COMMIT');
    return { fecha, estado: 'cargada', filas: focos.length };
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    cliente.release();
  }
}

const LOTE = 1000;

async function insertar(cliente: PoolClient, fecha: string, cargaId: number, focos: FocoInpe[]): Promise<void> {
  await cliente.query(
    `INSERT INTO focos (id, fecha, detectado_en, lat, lon, satelite, departamento, provincia,
                        dias_sin_lluvia, precipitacion, riesgo_fuego, frp, carga_id)
     SELECT f.id, $2::date, f.detectado_en, f.lat, f.lon, f.satelite, f.departamento, f.provincia,
            f.dias_sin_lluvia, f.precipitacion, f.riesgo_fuego, f.frp, $3::int
       FROM unnest($1::text[], $4::timestamptz[], $5::float8[], $6::float8[], $7::text[], $8::text[], $9::text[],
                   $10::int[], $11::float8[], $12::float8[], $13::float8[])
         AS f (id, detectado_en, lat, lon, satelite, departamento, provincia, dias_sin_lluvia, precipitacion, riesgo_fuego, frp)
     ON CONFLICT (id) DO UPDATE SET
       carga_id = EXCLUDED.carga_id, dias_sin_lluvia = EXCLUDED.dias_sin_lluvia, precipitacion = EXCLUDED.precipitacion,
       riesgo_fuego = EXCLUDED.riesgo_fuego, frp = EXCLUDED.frp`,
    [
      focos.map((f) => f.id),
      fecha,
      cargaId,
      focos.map((f) => f.detectadoEn),
      focos.map((f) => f.lat),
      focos.map((f) => f.lon),
      focos.map((f) => f.satelite),
      focos.map((f) => f.departamento),
      focos.map((f) => f.provincia),
      focos.map((f) => f.diasSinLluvia),
      focos.map((f) => f.precipitacion),
      focos.map((f) => f.riesgoFuego),
      focos.map((f) => f.frp),
    ],
  );
}

/** La fecha de hoy (AAAA-MM-DD) en Bolivia. */
export function hoyEnBolivia(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(ahora);
}

/**
 * Los días cargados hasta `hoy` (en Bolivia), del más nuevo al más viejo. Los archivos de INPE van por día UTC: desde
 * las 20:00 de Bolivia ya existe el de «mañana», casi vacío, y tomarlo como el último día hacía contestar «0 detecciones»
 * toda la noche. Ese día se usa recién cuando en Bolivia también es ese día.
 */
export async function fechasCargadas(base: Base, hoy: string = hoyEnBolivia()): Promise<string[]> {
  const { rows } = await base.query<{ f: string }>(
    `SELECT DISTINCT to_char(fecha, 'YYYY-MM-DD') AS f FROM cargas WHERE fecha <= $1::date ORDER BY f DESC LIMIT 30`,
    [hoy],
  );
  return rows.map((r) => r.f);
}

/** Los lugares que la base conoce (los que tuvieron alguna detección en los días cargados). */
export async function lugaresConocidos(base: Base): Promise<{ departamento: string; provincia: string }[]> {
  const { rows } = await base.query<{ departamento: string; provincia: string }>('SELECT DISTINCT departamento, provincia FROM focos');
  return rows;
}

/** La consulta directa: implementa `consultar_focos` y es el oráculo. */
export async function consultarFocos(base: Base, consulta: ConsultaFocos): Promise<ResultadoConsultaFocos> {
  const fechas = await fechasCargadas(base);
  const fecha = consulta.fecha ?? fechas[0];
  if (!fecha || !fechas.includes(fecha)) {
    return { estado: 'sin_datos', fecha: fecha ?? '', fechasDisponibles: fechas.slice(0, 7) };
  }

  const { rows: conocidos } = await base.query<{ departamento: string; provincia: string }>(
    'SELECT DISTINCT departamento, provincia FROM focos',
  );
  const r = resolverLugar(conocidos, consulta);
  if (r.estado !== 'ok') return r;
  const departamento = r.lugar?.departamento ?? null;
  const provincia = r.lugar?.provincia ?? null;
  const filtro = 'fecha = $1 AND ($2::text IS NULL OR departamento = $2) AND ($3::text IS NULL OR provincia = $3)';

  const [totales, ranking, carga] = await Promise.all([
    base.query<{ detecciones: number; riesgo: number | null; dias: number | null; frp: number | null }>(
      `SELECT count(*)::int AS detecciones, max(riesgo_fuego) AS riesgo, max(dias_sin_lluvia) AS dias, max(frp) AS frp
         FROM focos WHERE ${filtro}`,
      [fecha, departamento, provincia],
    ),
    base.query<{ departamento: string; provincia: string; n: number }>(
      `SELECT departamento, provincia, count(*)::int AS n FROM focos WHERE ${filtro}
        GROUP BY departamento, provincia ORDER BY n DESC, provincia LIMIT 3`,
      [fecha, departamento, provincia],
    ),
    base.query<{ cargada_en: Date }>('SELECT cargada_en FROM cargas WHERE fecha = $1 ORDER BY cargada_en DESC LIMIT 1', [
      fecha,
    ]),
  ]);
  const t = totales.rows[0];
  const cargadaEn = carga.rows[0]?.cargada_en;
  return {
    estado: 'ok',
    fecha,
    lugar: r.lugar,
    ...(r.aclaracion ? { aclaracion: r.aclaracion } : {}),
    detecciones: t?.detecciones ?? 0,
    riesgoFuegoMaximo: redondear(t?.riesgo ?? null, 2),
    diasSinLluviaMaximo: t?.dias ?? null,
    frpMaximo: redondear(t?.frp ?? null, 1),
    masAfectadas: provincia
      ? []
      : ranking.rows.map((x) => ({ lugar: { departamento: x.departamento, provincia: x.provincia }, detecciones: x.n })),
    fuente: `INPE — Programa Queimadas, carga del ${cargadaEn ? horaBolivia(cargadaEn) : fecha} (hora de Bolivia)`,
  };
}

type Resolucion =
  | { estado: 'ok'; lugar: Lugar | null; aclaracion?: string }
  | Extract<ResultadoConsultaFocos, { estado: 'ambiguo' | 'no_encontrado' }>;

/**
 * Qué lugar de la base corresponde a lo que pidió el modelo. Compara sin tildes ni mayúsculas («Velasco» encuentra «José
 * Miguel de Velasco»). Un nombre que está en dos departamentos (Cercado) es ambiguo, y un municipio conocido se responde
 * por su provincia, avisándolo.
 */
export function resolverLugar(
  conocidos: readonly { departamento: string; provincia: string }[],
  c: { departamento?: string; provincia?: string },
): Resolucion {
  const departamentos = [...new Set(conocidos.map((l) => l.departamento))].sort();
  let departamento: string | null = null;
  if (c.departamento) {
    const m = coincidencias(c.departamento, departamentos);
    if (m.length === 0) {
      return { estado: 'no_encontrado', buscado: c.departamento, sugerencias: departamentos.map((d) => ({ departamento: d })) };
    }
    if (m.length > 1) return { estado: 'ambiguo', buscado: c.departamento, opciones: m.map((d) => ({ departamento: d })) };
    departamento = m[0] ?? null;
  }
  if (!c.provincia) return { estado: 'ok', lugar: departamento ? { departamento } : null };

  const candidatas = conocidos.filter((l) => !departamento || l.departamento === departamento);
  const municipio = MUNICIPIOS[normalizar(c.provincia)];
  if (municipio) {
    const opciones = municipio
      .filter((m) => !departamento || normalizar(m.departamento) === normalizar(departamento))
      .map((m) => conocidos.find((l) => mismoLugar(l, m)) ?? m);
    if (opciones.length > 1) return { estado: 'ambiguo', buscado: c.provincia, opciones };
    const lugar = opciones[0];
    if (lugar) {
      return {
        estado: 'ok',
        lugar,
        aclaracion: `«${c.provincia}» es un municipio: el dato es de su provincia, ${lugar.provincia} (${lugar.departamento}).`,
      };
    }
  }
  const nombres = coincidencias(c.provincia, candidatas.map((l) => l.provincia));
  const encontradas = candidatas.filter((l) => nombres.includes(l.provincia));
  if (encontradas.length === 0) {
    return { estado: 'no_encontrado', buscado: c.provincia, sugerencias: sugerir(c.provincia, candidatas) };
  }
  if (encontradas.length > 1) return { estado: 'ambiguo', buscado: c.provincia, opciones: encontradas };
  return { estado: 'ok', lugar: encontradas[0] ?? null };
}

/** Sin tildes, sin mayúsculas, sin «provincia», «departamento» ni «el» delante («El Beni» y «Beni» son lo mismo). */
export function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(provincia|prov|departamento|depto|dpto|municipio)( de)? /, '')
    .replace(/^el /, '');
}

function coincidencias(buscado: string, nombres: readonly string[]): string[] {
  const b = normalizar(buscado);
  if (!b) return [];
  const exactas = nombres.filter((n) => normalizar(n) === b);
  if (exactas.length) return [...new Set(exactas)];
  return [...new Set(nombres.filter((n) => ` ${normalizar(n)} `.includes(` ${b} `)))];
}

function sugerir(buscado: string, candidatas: readonly { departamento: string; provincia: string }[]): Lugar[] {
  const palabras = normalizar(buscado).split(' ').filter((p) => p.length >= 4);
  const inicio = normalizar(buscado).slice(0, 3);
  return candidatas
    .filter((l) => {
      const n = normalizar(l.provincia);
      return n.startsWith(inicio) || palabras.some((p) => n.split(' ').includes(p));
    })
    .slice(0, 5);
}

function mismoLugar(a: Lugar, b: Lugar): boolean {
  return normalizar(a.departamento) === normalizar(b.departamento) && normalizar(a.provincia ?? '') === normalizar(b.provincia ?? '');
}

/**
 * Municipios que la gente nombra y su provincia. El CSV de INPE trae provincias, no municipios: sin esta tabla, «San
 * Ignacio de Velasco» no se encuentra, y «San Ignacio» a secas es ambiguo (Santa Cruz o Beni).
 */
export const MUNICIPIOS: Readonly<Record<string, readonly Required<Lugar>[]>> = (() => {
  const velasco = { departamento: 'Santa Cruz', provincia: 'José Miguel de Velasco' };
  const moxos = { departamento: 'El Beni', provincia: 'Moxos' };
  const chiquitos = { departamento: 'Santa Cruz', provincia: 'Chiquitos' };
  const vacaDiez = { departamento: 'El Beni', provincia: 'Vaca Díez' };
  const ballivian = { departamento: 'El Beni', provincia: 'José Ballivián' };
  const tabla: Record<string, Required<Lugar>[]> = {
    'san ignacio': [velasco, moxos],
    'san ignacio de velasco': [velasco],
    'san rafael de velasco': [velasco],
    'san ignacio de moxos': [moxos],
    'san jose de chiquitos': [chiquitos],
    robore: [chiquitos],
    'ascension de guarayos': [{ departamento: 'Santa Cruz', provincia: 'Guarayos' }],
    'puerto suarez': [{ departamento: 'Santa Cruz', provincia: 'Germán Busch' }],
    'san matias': [{ departamento: 'Santa Cruz', provincia: 'Ángel Sandoval' }],
    'santa cruz de la sierra': [{ departamento: 'Santa Cruz', provincia: 'Andrés Ibáñez' }],
    trinidad: [{ departamento: 'El Beni', provincia: 'Cercado' }],
    riberalta: [vacaDiez],
    guayaramerin: [vacaDiez],
    rurrenabaque: [ballivian],
    'san borja': [ballivian],
    'santa ana del yacuma': [{ departamento: 'El Beni', provincia: 'Yacuma' }],
    cobija: [{ departamento: 'Pando', provincia: 'Nicolás Suárez' }],
    ixiamas: [{ departamento: 'La Paz', provincia: 'Abel Iturralde' }],
  };
  return tabla;
})();

function redondear(n: number | null, decimales: number): number | null {
  if (n === null) return null;
  const f = 10 ** decimales;
  return Math.round(n * f) / f;
}

function horaBolivia(d: Date): string {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('es-BO', {
      timeZone: 'America/La_Paz',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${partes.day}/${partes.month} ${partes.hour}:${partes.minute}`;
}
