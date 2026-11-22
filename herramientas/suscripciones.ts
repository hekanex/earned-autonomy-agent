/**
 * El contrato de las escrituras de este negocio: `suscribir_alertas` y `dar_de_baja`, con sus argumentos. El teléfono NO
 * es un argumento: lo fija el webhook. La implementación vive en `dominio/negocio.ts`.
 */
import { z } from 'zod';

/** Los argumentos de `suscribir_alertas` y `dar_de_baja`. */
export const argumentosSuscripcion = z.object({
  provincia: z.string().min(2).max(60).describe('Provincia de Bolivia, por ejemplo «Chiquitos».'),
  departamento: z.string().min(2).max(60).optional().describe('Departamento, si el nombre de la provincia se repite.'),
});
export type ArgumentosSuscripcion = z.infer<typeof argumentosSuscripcion>;

export type Escritura = 'suscribir_alertas' | 'dar_de_baja';
export const ESCRITURAS: readonly Escritura[] = ['suscribir_alertas', 'dar_de_baja'];
