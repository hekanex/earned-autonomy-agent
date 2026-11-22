/**
 * Las funciones de este negocio: qué existe, su clase de riesgo, con qué nivel arranca y qué argumentos puede pasar el
 * modelo. Es parte del contrato que el arranque le pasa al agente (`herramientas/index.ts`); la implementación de cada
 * función vive en `dominio/`. El agente no importa esta carpeta: lo verifica `npm run check:frontera`.
 */
import type { FuncionDelNegocio } from '../agente/contrato.js';
import { consultaFocos } from './consultar-focos.js';
import { argumentosSuscripcion } from './suscripciones.js';

export const CATALOGO: readonly FuncionDelNegocio[] = [
  {
    nombre: 'consultar_focos',
    descripcion: 'Focos de calor por provincia, departamento y día: cantidad, riesgo de fuego, días sin lluvia y FRP. Fuente: INPE.',
    clase: 'lectura',
    nivelInicial: 'sugerir',
    parametros: consultaFocos,
    notaParaElModelo: 'Devuelve estado «ok» con las cifras, o «ambiguo», «no_encontrado» o «sin_datos».',
    // El juez compara cada respuesta con la base de INPE: la verdad está ahí.
    juzgada: true,
  },
  {
    nombre: 'suscribir_alertas',
    descripcion: 'Suscribe al contacto a las alertas de focos de calor de una provincia.',
    clase: 'escritura_reversible',
    nivelInicial: 'confirmar',
    parametros: argumentosSuscripcion,
  },
  {
    nombre: 'dar_de_baja',
    descripcion: 'Da de baja al contacto de las alertas de una provincia.',
    clase: 'escritura_reversible',
    nivelInicial: 'confirmar',
    parametros: argumentosSuscripcion,
  },
  {
    // Sin parámetros: el modelo nunca la ve. La redacta el sistema con cada carga de INPE y la aprueba el operador.
    nombre: 'difundir_alerta',
    descripcion: 'Envía una alerta a todos los suscriptores de una provincia.',
    clase: 'escritura_publica',
    nivelInicial: 'sugerir',
    soloOperador: true,
  },
];
