/**
 * El negocio de la demo en un solo punto de entrada: lo que el arranque (`servidor/principal.ts`) conecta al agente.
 * Para otro negocio se reemplaza esta carpeta con las mismas exportaciones: `crearDominio` (que devuelve un `Dominio`,
 * en `agente/contrato.ts`), `TABLAS_DE_LA_DEMO`, `resumenDeContactos` y `olvidarContactos`.
 */
import type { Dominio } from '../agente/contrato.js';
import type { Base } from '../base/postgres.js';
import { crearContactos, leerClave } from './contactos.js';
import { GUION } from './ensayo.js';
import { cargarDia, fechasCargadas } from './focos.js';
import { ultimosDias } from './inpe.js';
import { crearDifusion, crearNegocio } from './negocio.js';

const UNA_HORA = 60 * 60 * 1000;

/** `claveTelefonos`: 32 bytes en base64 (`CLAVE_TELEFONOS`); los teléfonos se guardan cifrados con ella. */
export function crearDominio(d: { base: Base; claveTelefonos: string; registrar: (linea: string) => void }): Dominio {
  const contactos = crearContactos(d.base, leerClave(d.claveTelefonos));
  return {
    negocio: crearNegocio(d.base, contactos),
    difusion: crearDifusion(d.base, contactos),
    // INPE: los últimos 3 días al arrancar; después, cada hora, hoy y ayer (el archivo del día crece durante el día).
    actualizar: { cadaMs: UNA_HORA, correr: (alArrancar) => cargarInpe(d.base, alArrancar ? 3 : 2, alArrancar, d.registrar) },
    ensayo: GUION,
  };
}

/** Carga los últimos días de INPE. Devuelve si entró algún archivo nuevo (con cada carga nueva se redactan las alertas). */
async function cargarInpe(base: Base, dias: number, alArrancar: boolean, registrar: (linea: string) => void): Promise<boolean> {
  let hubo = false;
  for (const fecha of ultimosDias(dias)) {
    try {
      const r = await cargarDia(base, fecha);
      if (r.estado === 'cargada') {
        hubo = true;
        registrar(`INPE ${fecha}: ${r.filas} detecciones en Bolivia`);
      }
      if (r.estado === 'sin_archivo') registrar(`INPE ${fecha}: todavía no publicado`);
    } catch (e) {
      registrar(`INPE ${fecha}: no se pudo cargar (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  if (alArrancar) registrar(`días cargados: ${(await fechasCargadas(base)).slice(0, 5).join(', ') || 'ninguno'}`);
  return hubo;
}

/** Las tablas del negocio que «reiniciar-demo» vacía. Los datos de INPE (`cargas` y `focos`) quedan. */
export const TABLAS_DE_LA_DEMO: readonly string[] = ['difusiones', 'suscripciones', 'contactos'];

/** Para «borrar-telefonos»: cuántos contactos hay y qué cuelga de ellos. */
export async function resumenDeContactos(base: Base): Promise<string> {
  const { rows } = await base.query<{ c: number; s: number }>(
    'SELECT (SELECT count(*) FROM contactos)::int AS c, (SELECT count(*) FROM suscripciones)::int AS s',
  );
  return `Hay ${rows[0]?.c ?? 0} contactos y ${rows[0]?.s ?? 0} suscripciones.`;
}

/** Después del evento: borra los contactos (teléfonos cifrados) y sus suscripciones. */
export async function olvidarContactos(base: Base): Promise<void> {
  await base.query('DELETE FROM suscripciones');
  await base.query('DELETE FROM contactos');
}
