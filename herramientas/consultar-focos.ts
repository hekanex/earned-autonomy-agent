/**
 * El contrato de `consultar_focos`: lo que el agente le pide al negocio y lo que el negocio contesta. El agente lo ve por
 * acá; la implementación vive en `dominio/` (la consulta directa a la base, que también es el oráculo que lo juzga).
 */
import { z } from 'zod';

export const consultaFocos = z.object({
  departamento: z
    .string()
    .min(2)
    .max(60)
    .optional()
    .describe('Departamento de Bolivia, por ejemplo «Santa Cruz» o «Beni».'),
  provincia: z
    .string()
    .min(2)
    .max(60)
    .optional()
    .describe('Provincia, por ejemplo «Chiquitos» o «José Miguel de Velasco». Nunca un municipio.'),
  fecha: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe('Día en formato AAAA-MM-DD. Sin fecha, el último día cargado.'),
});

export type ConsultaFocos = z.infer<typeof consultaFocos>;

/** Un lugar tal como está en la base: la provincia siempre va con su departamento. */
export interface Lugar {
  departamento: string;
  provincia?: string;
}

export type ResultadoConsultaFocos =
  | {
      estado: 'ok';
      /** Día del archivo de INPE (AAAA-MM-DD, en UTC). */
      fecha: string;
      /** `null`: toda Bolivia. */
      lugar: Lugar | null;
      /** Si se pidió un municipio conocido: de qué provincia es el dato. */
      aclaracion?: string;
      /** Detecciones de todos los satélites (un mismo fuego puede verse varias veces en el día). */
      detecciones: number;
      /** De 0 a 1. */
      riesgoFuegoMaximo: number | null;
      diasSinLluviaMaximo: number | null;
      /** Potencia radiativa del fuego, en MW. */
      frpMaximo: number | null;
      /** Las provincias con más detecciones dentro del lugar pedido (hasta 3). */
      masAfectadas: { lugar: Lugar; detecciones: number }[];
      /** «INPE — Programa Queimadas, carga del 19/11 21:04 (hora de Bolivia)». */
      fuente: string;
    }
  /** El nombre corresponde a más de un lugar: hay que preguntar cuál. */
  | { estado: 'ambiguo'; buscado: string; opciones: Lugar[] }
  /** No hay registros con ese nombre en los días cargados (puede que no haya habido focos ahí, o que se llame distinto). */
  | { estado: 'no_encontrado'; buscado: string; sugerencias: Lugar[] }
  /** Ese día no está cargado. */
  | { estado: 'sin_datos'; fecha: string; fechasDisponibles: string[] }
  /** La base no respondió. */
  | { estado: 'error'; mensaje: string };
