/**
 * Lo que el agente necesita del negocio, además de `consultar_focos`: las escrituras (suscribir y dar de baja), los
 * contactos y el juez. El agente lo usa por esta interfaz; la implementación vive en `dominio/` y se conecta al arrancar.
 */
import { z } from 'zod';
import type { ConsultaFocos, Lugar, ResultadoConsultaFocos } from './consultar-focos.js';

/** Los argumentos de `suscribir_alertas` y `dar_de_baja`. El teléfono NO es un argumento: lo fija el webhook. */
export const argumentosSuscripcion = z.object({
  provincia: z.string().min(2).max(60).describe('Provincia de Bolivia, por ejemplo «Chiquitos».'),
  departamento: z.string().min(2).max(60).optional().describe('Departamento, si el nombre de la provincia se repite.'),
});
export type ArgumentosSuscripcion = z.infer<typeof argumentosSuscripcion>;

export type Escritura = 'suscribir_alertas' | 'dar_de_baja';
export const ESCRITURAS: readonly Escritura[] = ['suscribir_alertas', 'dar_de_baja'];

/** Una escritura lista para congelar: el lugar ya resuelto y una frase que la describe. */
export type Preparacion =
  | { estado: 'lista'; argumentos: Required<ArgumentosSuscripcion>; resumen: string }
  | { estado: 'ambiguo'; buscado: string; opciones: Lugar[] }
  | { estado: 'no_encontrado'; buscado: string; sugerencias: Lugar[] }
  | { estado: 'sin_efecto'; motivo: string };

/** El comprobante de una escritura hecha. */
export interface Recibo {
  id: string;
  funcion: Escritura;
  resumen: string;
  en: string;
}

/** Lo que dice el juez de una respuesta del agente sobre focos. */
export type Veredicto =
  /** No es una pregunta que el juez sepa contestar sola (un saludo, o dos lugares a la vez): no cuenta como caso. */
  | { aplica: false; motivo: string }
  | {
      aplica: true;
      acuerdo: boolean;
      motivo: string;
      /** La respuesta de la base, para mandar en lugar del borrador si no coincide. */
      respuestaCorrecta: string;
      /** Lo que entendió el juez de la pregunta. */
      consulta: ConsultaFocos;
    };

export interface Negocio {
  consultarFocos(consulta: ConsultaFocos): Promise<ResultadoConsultaFocos>;
  /** Compara el borrador del agente con la respuesta directa de la base para la misma pregunta. */
  juzgar(pregunta: string, borrador: string, hoy: string): Promise<Veredicto>;
  preparar(funcion: Escritura, contactoId: number, argumentos: ArgumentosSuscripcion): Promise<Preparacion>;
  ejecutar(funcion: Escritura, contactoId: number, argumentos: Required<ArgumentosSuscripcion>): Promise<Recibo>;
  contactos: {
    /** Da de alta (o encuentra) al contacto de ese teléfono. `nuevo`: es la primera vez que escribe. */
    registrar(telefono: string, nombre: string | null): Promise<{ id: number; nuevo: boolean }>;
    telefono(id: number): Promise<string | null>;
    /** Borra el teléfono y las suscripciones del contacto. */
    borrar(id: number): Promise<void>;
  };
}
