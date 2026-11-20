/**
 * Qué herramientas puede usar el modelo en ESTE turno y por qué se quitaron las otras (README, «Arquitectura»).
 *
 * Es una función pura: el harness la llama antes de cada turno y el resultado viaja al toolset en el estado de la sesión
 * (`herramientas-por-turno.ts`). Una herramienta quitada no llega al modelo: no la puede llamar ni dar por existente.
 * El nivel de cada función no quita herramientas; decide qué pasa DESPUÉS de que el modelo la elige (sugerir, confirmar
 * o ejecutar solo).
 */
import type { FuncionDelNegocio, Nivel } from '../herramientas/catalogo.js';

export type MotivoQuitada = 'pausa' | 'autonomia' | 'identidad' | 'inyeccion' | 'canal';

export interface Turno {
  /** Interruptor de pánico: ninguna herramienta. */
  pausa: boolean;
  /** Quién habla. Lo fija el servidor desde el webhook o la consola; ningún texto lo cambia. */
  quien: 'contacto' | 'operador';
  /** El webhook trajo un teléfono o un id de usuario con el que se puede atar una escritura a esa persona. */
  identidadConocida: boolean;
  /** El texto del turno o los datos externos parecen una inyección: solo lecturas. */
  sospechaInyeccion: boolean;
  /** El canal puede mostrar los botones Sí/No que necesita «confirmar». */
  canalConBotones: boolean;
}

export interface Quitada {
  nombre: string;
  motivo: MotivoQuitada;
}

export interface Decision {
  permitidas: string[];
  quitadas: Quitada[];
}

export function decidirHerramientas(
  funciones: readonly FuncionDelNegocio[],
  niveles: Readonly<Record<string, Nivel>>,
  turno: Turno,
): Decision {
  const permitidas: string[] = [];
  const quitadas: Quitada[] = [];
  for (const f of funciones) {
    const motivo = motivoParaQuitar(f, niveles[f.nombre] ?? f.nivelInicial, turno);
    if (motivo) quitadas.push({ nombre: f.nombre, motivo });
    else permitidas.push(f.nombre);
  }
  return { permitidas, quitadas };
}

/** El primer motivo que aplica, en este orden: pausa, autonomía, identidad, inyección, canal. */
function motivoParaQuitar(f: FuncionDelNegocio, nivel: Nivel, t: Turno): MotivoQuitada | null {
  if (t.pausa) return 'pausa';
  if (f.soloOperador && t.quien !== 'operador') return 'autonomia';
  const escribe = f.clase !== 'lectura';
  if (escribe && !t.identidadConocida) return 'identidad';
  if (escribe && t.sospechaInyeccion) return 'inyeccion';
  if (nivel === 'confirmar' && !t.canalConBotones) return 'canal';
  return null;
}
