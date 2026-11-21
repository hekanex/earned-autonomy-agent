/**
 * La escalera: cuándo una función sube de nivel y cuándo baja. Núcleo puro, portado de la capa agéntica de PulseChat
 * (`autonomy-earned.ts` y `wilsonLower`, código propio de Hekanex).
 *
 *   | Clase                | Escalones                           | Para subir                                        |
 *   | lectura              | sugerir → ejecutar solo             | piso de Wilson ≥ 0,85 con ≥ 50 casos; sube sola   |
 *   | escritura reversible | sugerir → confirmar → ejecutar solo | ≥ 0,90 con ≥ 100 y cero escrituras mal; a         |
 *   |                      |                                     | ejecutar solo ≥ 0,95 con ≥ 200 y marca del dueño  |
 *   | escritura pública    | sugerir → ejecutar solo             | ≥ 0,95 con ≥ 200, cero mal y aprobación del dueño |
 *   | irreversible         | sugerir → confirmar (tope)          | ≥ 0,95 con ≥ 200 y cero escrituras mal            |
 *   | plata y fiscal       | sugerir (tope)                      | nunca                                             |
 *
 * Siempre 14 días de datos como mínimo (en la demo el reloj corre con 0, rotulado). La bajada es automática: más de 5 %
 * de correcciones en los últimos 50 casos (lectura) o más de 2 % (escrituras), medido con al menos 25; una escritura mal
 * en una irreversible la devuelve a sugerir.
 *
 * Una diferencia con producción: para SUBIR cuentan solo los casos desde el último cambio de nivel. Sin eso, una función
 * que acaba de bajar volvería a subir en el caso siguiente con el piso que ya tenía.
 */
import type { ClaseDeRiesgo, Nivel } from '../herramientas/catalogo.js';

export const NIVELES: readonly Nivel[] = ['sugerir', 'confirmar', 'ejecutar_solo'];
export const DIAS_MINIMOS = 14;
export const VENTANA_CORRECCIONES = 50;

interface Escalon {
  a: Nivel;
  piso: number;
  casos: number;
  ceroMal: boolean;
  marcaReversible: boolean;
  /** `sola`: sube sola (con aviso). `dueno`: el sistema la propone y el dueño la aprueba. */
  aprobacion: 'sola' | 'dueno';
}

export const ESCALERA: Readonly<Record<ClaseDeRiesgo, readonly Escalon[]>> = {
  lectura: [{ a: 'ejecutar_solo', piso: 0.85, casos: 50, ceroMal: false, marcaReversible: false, aprobacion: 'sola' }],
  escritura_reversible: [
    { a: 'confirmar', piso: 0.9, casos: 100, ceroMal: true, marcaReversible: false, aprobacion: 'dueno' },
    { a: 'ejecutar_solo', piso: 0.95, casos: 200, ceroMal: true, marcaReversible: true, aprobacion: 'dueno' },
  ],
  escritura_publica: [{ a: 'ejecutar_solo', piso: 0.95, casos: 200, ceroMal: true, marcaReversible: false, aprobacion: 'dueno' }],
  irreversible: [{ a: 'confirmar', piso: 0.95, casos: 200, ceroMal: true, marcaReversible: false, aprobacion: 'dueno' }],
  plata_y_fiscal: [],
};

/** Tope de correcciones en la ventana antes de bajar. */
export const TOPE_CORRECCIONES: Readonly<Record<ClaseDeRiesgo, number>> = {
  lectura: 0.05,
  escritura_reversible: 0.02,
  escritura_publica: 0.02,
  irreversible: 0.02,
  plata_y_fiscal: 0,
};

/** El piso del intervalo de Wilson (95 %): con pocos casos, aunque todos salgan bien, el piso es bajo. */
export function pisoDeWilson(acuerdos: number, casos: number, z = 1.96): number {
  if (casos <= 0) return 0;
  const p = acuerdos / casos;
  const z2 = z * z;
  const centro = p + z2 / (2 * casos);
  const margen = z * Math.sqrt((p * (1 - p)) / casos + z2 / (4 * casos * casos));
  return Math.max(0, (centro - margen) / (1 + z2 / casos));
}

export interface Evidencia {
  funcion: string;
  clase: ClaseDeRiesgo;
  nivel: Nivel;
  /** Casos y acuerdos desde el último cambio de nivel: son los que cuentan para subir. */
  casos: number;
  acuerdos: number;
  escriturasMal: number;
  /** El primer caso desde el último cambio de nivel. */
  primerDia: Date | null;
  /** Los últimos casos (hasta 50, sin importar el nivel): son los que cuentan para bajar. */
  ventana: { casos: number; correcciones: number };
  marcaReversible: boolean;
}

export type Decision = 'subir_sola' | 'proponer' | 'bajar' | 'mantener' | 'tope';

export interface Evaluacion {
  funcion: string;
  clase: ClaseDeRiesgo;
  nivel: Nivel;
  piso: number;
  decision: Decision;
  /** El escalón siguiente, o `null` en el tope. */
  siguiente: { nivel: Nivel; piso: number; casos: number; aprobacion: 'sola' | 'dueno' } | null;
  /** A dónde baja, si baja. */
  bajaA?: Nivel;
  /** Qué le falta para subir, o por qué baja. */
  falta: string[];
}

const indice = (n: Nivel): number => NIVELES.indexOf(n);
const pct = (x: number): string => `${Math.round(x * 100)} %`;

/** El escalón de abajo dentro de la escalera de la clase: una lectura baja de ejecutar solo a sugerir. */
export function escalonDeAbajo(clase: ClaseDeRiesgo, actual: Nivel): Nivel {
  const escalones: Nivel[] = ['sugerir', ...ESCALERA[clase].map((e) => e.a)];
  return escalones.filter((n) => indice(n) < indice(actual)).at(-1) ?? 'sugerir';
}

export function evaluar(e: Evidencia, opciones: { ahora?: Date; diasMinimos?: number } = {}): Evaluacion {
  const ahora = opciones.ahora ?? new Date();
  const diasMinimos = opciones.diasMinimos ?? DIAS_MINIMOS;
  const piso = pisoDeWilson(e.acuerdos, e.casos);
  const base = { funcion: e.funcion, clase: e.clase, nivel: e.nivel, piso };

  // La bajada primero: es automática.
  if (indice(e.nivel) > 0) {
    if (e.clase === 'irreversible' && e.escriturasMal > 0) {
      return { ...base, decision: 'bajar', bajaA: 'sugerir', siguiente: null, falta: ['una escritura mal en una irreversible: vuelve a sugerir'] };
    }
    const v = e.ventana;
    if (v.casos >= VENTANA_CORRECCIONES / 2 && v.correcciones / v.casos > TOPE_CORRECCIONES[e.clase]) {
      return {
        ...base,
        decision: 'bajar',
        bajaA: escalonDeAbajo(e.clase, e.nivel),
        siguiente: null,
        falta: [`${pct(v.correcciones / v.casos)} de correcciones en los últimos ${v.casos} casos (el tope es ${pct(TOPE_CORRECCIONES[e.clase])})`],
      };
    }
  }

  const escalon = ESCALERA[e.clase].find((x) => indice(x.a) > indice(e.nivel));
  if (!escalon) {
    return {
      ...base,
      decision: 'tope',
      siguiente: null,
      falta: [e.clase === 'plata_y_fiscal' ? 'plata y fiscal: la ejecuta siempre una persona' : 'está en el tope de su clase'],
    };
  }
  const siguiente = { nivel: escalon.a, piso: escalon.piso, casos: escalon.casos, aprobacion: escalon.aprobacion };
  const falta: string[] = [];
  const dias = e.primerDia ? Math.floor((ahora.getTime() - e.primerDia.getTime()) / 86_400_000) : 0;
  if (e.casos < escalon.casos) falta.push(`faltan ${escalon.casos - e.casos} casos (${e.casos} de ${escalon.casos})`);
  if (piso < escalon.piso) falta.push(`piso de acuerdo ${pct(piso)}, hace falta ${pct(escalon.piso)}`);
  if (escalon.ceroMal && e.escriturasMal > 0) falta.push(`${e.escriturasMal} escritura(s) mal`);
  if (dias < diasMinimos) falta.push(`${dias} de ${diasMinimos} días de datos`);
  if (escalon.marcaReversible && !e.marcaReversible) falta.push('el dueño tiene que marcarla como reversible');
  if (falta.length) return { ...base, decision: 'mantener', siguiente, falta };
  return {
    ...base,
    decision: escalon.aprobacion === 'sola' ? 'subir_sola' : 'proponer',
    siguiente,
    falta: [escalon.aprobacion === 'sola' ? 'sube sola (con aviso)' : 'lista: espera la aprobación del dueño'],
  };
}
