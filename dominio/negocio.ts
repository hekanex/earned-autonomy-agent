/**
 * La implementación del negocio que el agente recibe al arrancar (`Negocio` y `Difusion`, en `agente/contrato.ts`):
 * la consulta de focos de calor, el juez, las suscripciones y los borradores de alerta para la difusión.
 */
import { randomBytes } from 'node:crypto';
import type { Argumentos, Difusion, Negocio, Preparacion, Recibo } from '../agente/contrato.js';
import type { Base } from '../base/postgres.js';
import type { ConsultaFocos, Lugar } from '../herramientas/consultar-focos.js';
import { ESCRITURAS, type ArgumentosSuscripcion, type Escritura } from '../herramientas/suscripciones.js';
import type { Contactos } from './contactos.js';
import { consultarFocos, fechasCargadas, lugaresConocidos, resolverLugar } from './focos.js';
import { juzgar } from './juez.js';

/** El nombre de la función de difusión en el catálogo. */
export const DIFUNDIR = 'difundir_alerta';

function escritura(funcion: string): Escritura {
  if (!(ESCRITURAS as readonly string[]).includes(funcion)) throw new Error(`escritura desconocida: ${funcion}`);
  return funcion as Escritura;
}

export function crearNegocio(base: Base, contactos: Contactos): Negocio {
  return {
    async leer(funcion, argumentos) {
      if (funcion !== 'consultar_focos') throw new Error(`lectura desconocida: ${funcion}`);
      return consultarFocos(base, argumentos as ConsultaFocos);
    },

    juzgar: (pregunta, borrador, hoy) =>
      juzgar(pregunta, borrador, hoy, { consultar: (c) => consultarFocos(base, c), conocidos: () => lugaresConocidos(base) }),

    async preparar(funcion, contactoId, argumentos): Promise<Preparacion> {
      const f = escritura(funcion);
      const pedido = argumentos as ArgumentosSuscripcion;
      const r = resolverLugar(await lugaresConocidos(base), pedido);
      if (r.estado !== 'ok') return r;
      const lugar = r.lugar;
      if (!lugar?.provincia) return { estado: 'no_encontrado', buscado: pedido.provincia, sugerencias: [] };
      const l = { departamento: lugar.departamento, provincia: lugar.provincia };
      const suscripto = await contactos.estaSuscripto(contactoId, l);
      if (f === 'suscribir_alertas' && suscripto) return { estado: 'sin_efecto', motivo: `ya está suscripto a ${nombre(l)}` };
      if (f === 'dar_de_baja' && !suscripto) return { estado: 'sin_efecto', motivo: `no está suscripto a ${nombre(l)}` };
      return {
        estado: 'lista',
        argumentos: l,
        resumen:
          f === 'suscribir_alertas'
            ? `suscribirte a las alertas de focos de calor de ${nombre(l)}`
            : `darte de baja de las alertas de focos de calor de ${nombre(l)}`,
      };
    },

    async ejecutar(funcion, contactoId, argumentos): Promise<Recibo> {
      const f = escritura(funcion);
      const l = argumentos as Required<ArgumentosSuscripcion>;
      if (f === 'suscribir_alertas') await contactos.suscribir(contactoId, l);
      else await contactos.darDeBaja(contactoId, l);
      return {
        id: `R-${randomBytes(3).toString('hex').toUpperCase()}`,
        funcion: f,
        resumen: f === 'suscribir_alertas' ? `suscripto a ${nombre(l)}` : `dado de baja de ${nombre(l)}`,
        en: new Date().toISOString(),
      };
    },

    contactos: { registrar: contactos.registrar, telefono: contactos.telefono, borrar: contactos.borrar },
  };
}

/** La difusión (F-4): un borrador de alerta por provincia con suscriptores y detecciones nuevas en el último día cargado. */
export function crearDifusion(base: Base, contactos: Contactos): Difusion {
  return {
    async redactar() {
      const fecha = (await fechasCargadas(base))[0];
      if (!fecha) return [];
      return (await borradoresDeAlerta(base, contactos, fecha)).map((b) => {
        const clave = `${b.lugar.departamento}|${b.lugar.provincia}|${b.fecha}`;
        return {
          funcion: DIFUNDIR,
          clave,
          envio: `${clave}:${b.detecciones}`,
          texto: b.texto,
          destinatarios: b.suscriptores,
          datos: { lugar: b.lugar, fecha: b.fecha, detecciones: b.detecciones },
        };
      });
    },
    async destinatarios(_funcion, datos: Argumentos) {
      return contactos.suscriptores(datos.lugar as Required<Lugar>);
    },
    async registrar(_funcion, datos: Argumentos, texto, r) {
      await registrarDifusion(base, {
        lugar: datos.lugar as Required<Lugar>,
        fecha: String(datos.fecha),
        detecciones: Number(datos.detecciones),
        texto,
        destinatarios: r.destinatarios,
        enviados: r.enviados,
      });
    },
  };
}

export interface BorradorDeAlerta {
  lugar: Required<Lugar>;
  fecha: string;
  detecciones: number;
  suscriptores: number;
  texto: string;
}

/**
 * Los borradores de alerta del día: uno por provincia con suscriptores y con detecciones nuevas desde la última alerta.
 * Los arma el sistema con los datos de la carga; los aprueba, edita o rechaza el operador (F-4).
 */
export async function borradoresDeAlerta(base: Base, contactos: Contactos, fecha: string): Promise<BorradorDeAlerta[]> {
  const borradores: BorradorDeAlerta[] = [];
  for (const p of await contactos.provinciasConSuscriptores()) {
    const r = await consultarFocos(base, { departamento: p.departamento, provincia: p.provincia, fecha });
    if (r.estado !== 'ok' || r.detecciones === 0) continue;
    const { rows } = await base.query<{ n: number | null }>(
      'SELECT max(detecciones) AS n FROM difusiones WHERE departamento = $1 AND provincia = $2 AND fecha = $3',
      [p.departamento, p.provincia, fecha],
    );
    if ((rows[0]?.n ?? 0) >= r.detecciones) continue; // ya se avisó con esa cifra o una mayor
    const [a, m, d] = fecha.split('-');
    const riesgo = r.riesgoFuegoMaximo === null ? '' : `, riesgo de fuego máximo ${Math.round(r.riesgoFuegoMaximo * 100)} %`;
    borradores.push({
      lugar: { departamento: p.departamento, provincia: p.provincia },
      fecha,
      detecciones: r.detecciones,
      suscriptores: p.suscriptores,
      texto:
        `⚠️ Focos de calor en ${nombre(p)}: ${new Intl.NumberFormat('es-BO').format(r.detecciones)} detecciones el ${d}/${m}/${a}${riesgo}.\n` +
        `Fuente: ${r.fuente}. Demostración: no es una alerta oficial.`,
    });
  }
  return borradores;
}

export async function registrarDifusion(
  base: Base,
  b: { lugar: Required<Lugar>; fecha: string; detecciones: number; texto: string; destinatarios: number; enviados: number },
): Promise<void> {
  await base.query(
    `INSERT INTO difusiones (departamento, provincia, fecha, detecciones, texto, destinatarios, enviados)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [b.lugar.departamento, b.lugar.provincia, b.fecha, b.detecciones, b.texto, b.destinatarios, b.enviados],
  );
}

function nombre(l: Required<Lugar>): string {
  return `la provincia ${l.provincia} (${l.departamento})`;
}
