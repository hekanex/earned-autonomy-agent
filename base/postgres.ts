/**
 * Un solo Postgres para el negocio y el agente (README, «Arquitectura»). Cada carpeta trae su `esquema.sql`, idempotente
 * (`CREATE ... IF NOT EXISTS`), y el arranque los aplica en orden.
 */
import { readFile } from 'node:fs/promises';
import pg from 'pg';

export type Base = pg.Pool;

/** `esquema`: las pruebas trabajan en un esquema propio para no tocar los datos de desarrollo. */
export function conectar(url: string, opciones: { esquema?: string } = {}): Base {
  if (opciones.esquema && !/^[a-z_][a-z0-9_]*$/.test(opciones.esquema)) throw new Error('nombre de esquema inválido');
  return new pg.Pool({
    connectionString: url,
    max: Number(process.env.BASE_CONEXIONES) || 20,
    ...(opciones.esquema ? { options: `-c search_path=${opciones.esquema}` } : {}),
  });
}

export async function aplicarEsquemas(base: Base, archivos: readonly URL[]): Promise<void> {
  for (const archivo of archivos) await base.query(await readFile(archivo, 'utf8'));
}

/** Los esquemas de todo el repo, en el orden en que se aplican. */
export const ESQUEMAS: readonly URL[] = [
  new URL('../dominio/esquema.sql', import.meta.url),
  new URL('../canal/esquema.sql', import.meta.url),
  new URL('../agente/esquema.sql', import.meta.url),
];
