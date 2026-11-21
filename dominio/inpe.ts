/**
 * El archivo diario de focos de calor de INPE (Programa Queimadas) para Sudamérica, filtrado a Bolivia. Son datos
 * abiertos y sin clave. Para Bolivia, la columna `municipio` trae la provincia y `estado` el departamento.
 * Fuente: INPE — Programa Queimadas. Demostración: no es una alerta oficial.
 */
export const URL_INPE = 'https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/diario/America_Sul/';

/** Los últimos `n` días en UTC (los archivos de INPE van por día UTC), del más nuevo al más viejo. */
export function ultimosDias(n: number, desde: Date = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => new Date(desde.getTime() - i * 86_400_000).toISOString().slice(0, 10));
}

export function archivoDelDia(fecha: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error(`fecha inválida: ${fecha} (AAAA-MM-DD)`);
  return `focos_diario_${fecha.replaceAll('-', '')}.csv`;
}

export interface FocoInpe {
  id: string;
  /** ISO 8601 en UTC. */
  detectadoEn: string;
  lat: number;
  lon: number;
  satelite: string;
  departamento: string;
  provincia: string;
  diasSinLluvia: number | null;
  precipitacion: number | null;
  riesgoFuego: number | null;
  frp: number | null;
}

const COLUMNAS = [
  'id',
  'lat',
  'lon',
  'data_hora_gmt',
  'satelite',
  'municipio',
  'estado',
  'pais',
  'numero_dias_sem_chuva',
  'precipitacao',
  'risco_fogo',
  'frp',
] as const;
type Columna = (typeof COLUMNAS)[number];

/** Las filas de Bolivia de un CSV de INPE. Falla si el archivo cambió de formato: mejor que cargar columnas corridas. */
export function focosDeBolivia(csv: string): FocoInpe[] {
  const lineas = csv.split(/\r?\n/).filter((l) => l.trim() !== '');
  const encabezado = lineas.shift();
  if (!encabezado) return [];
  const nombres = separar(encabezado).map((n) => n.trim().replace(/^﻿/, ''));
  const indice = Object.fromEntries(
    COLUMNAS.map((c) => {
      const i = nombres.indexOf(c);
      if (i < 0) throw new Error(`El CSV de INPE cambió de formato: falta la columna «${c}»`);
      return [c, i];
    }),
  ) as Record<Columna, number>;

  const focos: FocoInpe[] = [];
  for (const linea of lineas) {
    const valores = separar(linea);
    const campo = (c: Columna): string => (valores[indice[c]] ?? '').trim();
    if (campo('pais') !== 'Bolivia') continue;
    const lat = Number(campo('lat'));
    const lon = Number(campo('lon'));
    const fechaHora = campo('data_hora_gmt');
    if (!campo('id') || !Number.isFinite(lat) || !Number.isFinite(lon) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(fechaHora)) {
      continue; // una fila rota no frena la carga del día
    }
    focos.push({
      id: campo('id'),
      detectadoEn: `${fechaHora.replace(' ', 'T')}Z`,
      lat,
      lon,
      satelite: campo('satelite'),
      departamento: campo('estado'),
      provincia: campo('municipio'),
      diasSinLluvia: numero(campo('numero_dias_sem_chuva')),
      precipitacion: numero(campo('precipitacao')),
      riesgoFuego: numero(campo('risco_fogo')),
      frp: numero(campo('frp')),
    });
  }
  return focos;
}

/** Baja el archivo de un día. `null` si INPE todavía no lo publicó. */
export async function bajarDia(fecha: string, f: typeof fetch = fetch): Promise<string | null> {
  const res = await f(URL_INPE + archivoDelDia(fecha), { signal: AbortSignal.timeout(120_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`INPE respondió ${res.status} para ${archivoDelDia(fecha)}`);
  return await res.text();
}

/** INPE marca «sin dato» con -999 o con el campo vacío. */
function numero(s: string): number | null {
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n > -999 ? n : null;
}

/** Una línea de CSV, con comillas por si algún nombre trae una coma. */
function separar(linea: string): string[] {
  const campos: string[] = [];
  let actual = '';
  let entreComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea.charAt(i);
    if (entreComillas) {
      if (c !== '"') actual += c;
      else if (linea.charAt(i + 1) === '"') {
        actual += '"';
        i++;
      } else entreComillas = false;
    } else if (c === '"') entreComillas = true;
    else if (c === ',') {
      campos.push(actual);
      actual = '';
    } else actual += c;
  }
  campos.push(actual);
  return campos;
}
