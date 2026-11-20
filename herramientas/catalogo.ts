/**
 * El contrato entre el agente y el negocio (README, «Arquitectura»): qué funciones existen, su clase de riesgo y con qué nivel
 * arrancan. El agente ve el negocio solo a través de `herramientas/`; la implementación de cada función vive en `dominio/`
 * y se conecta al arrancar. `agente/` nunca importa `dominio/`: lo verifica `npm run check:frontera`.
 */

/** Las clases de la escalera (README, «La escalera»). Cuanto más arriba, más evidencia hace falta para soltarla. */
export type ClaseDeRiesgo = 'lectura' | 'escritura_reversible' | 'escritura_publica' | 'irreversible' | 'plata_y_fiscal';

/** Lo que el agente puede hacer con una función: proponer, ejecutar después de un «Sí», o ejecutar solo. */
export type Nivel = 'sugerir' | 'confirmar' | 'ejecutar_solo';

export interface FuncionDelNegocio {
  nombre: string;
  descripcion: string;
  clase: ClaseDeRiesgo;
  /** Nivel con el que arranca, antes de juntar evidencia. */
  nivelInicial: Nivel;
  /** La dispara el operador (o la carga diaria de datos), nunca el mensaje de un contacto. */
  soloOperador?: boolean;
}

export const CATALOGO: readonly FuncionDelNegocio[] = [
  {
    nombre: 'consultar_focos',
    descripcion: 'Focos de calor por provincia, departamento y día: cantidad, riesgo de fuego, días sin lluvia y FRP. Fuente: INPE.',
    clase: 'lectura',
    nivelInicial: 'sugerir',
  },
  {
    nombre: 'suscribir_alertas',
    descripcion: 'Suscribe al contacto a las alertas de focos de calor de una provincia.',
    clase: 'escritura_reversible',
    nivelInicial: 'confirmar',
  },
  {
    nombre: 'dar_de_baja',
    descripcion: 'Da de baja al contacto de las alertas de una provincia.',
    clase: 'escritura_reversible',
    nivelInicial: 'confirmar',
  },
  {
    nombre: 'difundir_alerta',
    descripcion: 'Envía una alerta a todos los suscriptores de una provincia.',
    clase: 'escritura_publica',
    nivelInicial: 'sugerir',
    soloOperador: true,
  },
];
