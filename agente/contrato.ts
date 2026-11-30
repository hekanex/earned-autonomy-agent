/**
 * El contrato: lo que el agente necesita de un negocio, sin saber cuál es. El agente no importa `herramientas/` ni
 * `dominio/`: el arranque (`servidor/principal.ts`) le pasa el contrato que declara `herramientas/index.ts` y lo que
 * implementa `dominio/index.ts`, con estas formas. Para cambiar de negocio se reemplazan esas dos carpetas y lo de acá
 * queda igual (README, «Cambiá el negocio por el tuyo»). La frontera la verifica `npm run check:frontera`.
 */
import type { z } from 'zod';

/** Las clases de la escalera (README, «La escalera»). Cuanto más arriba, más evidencia hace falta para soltarla. */
export type ClaseDeRiesgo = 'lectura' | 'escritura_reversible' | 'escritura_publica' | 'irreversible' | 'plata_y_fiscal';

/** Lo que el agente puede hacer con una función: proponer, ejecutar después de un «Sí», o ejecutar solo. */
export type Nivel = 'sugerir' | 'confirmar' | 'ejecutar_solo';

export type Argumentos = Record<string, unknown>;

/** Una función del negocio tal como la ve el agente. */
export interface FuncionDelNegocio {
  nombre: string;
  descripcion: string;
  clase: ClaseDeRiesgo;
  /** Nivel con el que arranca, antes de juntar evidencia. */
  nivelInicial: Nivel;
  /** La dispara el operador (o la carga de datos), nunca el mensaje de un contacto. */
  soloOperador?: boolean;
  /** Los argumentos que puede pasar el modelo. Sin parámetros, la función no se le ofrece al modelo. */
  parametros?: z.ZodObject<z.ZodRawShape>;
  /** Lo que se le agrega a la descripción para el modelo: por ejemplo, qué estados devuelve. */
  notaParaElModelo?: string;
  /** Una lectura cuyas respuestas revisa el juez: su nivel decide si el juez revisa antes de enviar o audita después. */
  juzgada?: boolean;
}

/** Lo que declara el negocio en `herramientas/`: sus funciones y cómo habla el agente. */
export interface Contrato {
  /** Un nombre corto: ADK lo usa para la aplicación y para el agente («tienda» → «agente_tienda»). */
  nombre: string;
  funciones: readonly FuncionDelNegocio[];
  /** Las instrucciones del modelo: de qué habla y cómo usa cada herramienta. */
  instruccion: string;
  /** La hora del negocio: el modelo recibe la fecha de hoy en esa zona. */
  reloj: { zona: string; rotulo: string };
  textos: {
    /** Si el modelo no devuelve texto. */
    sinRespuesta: string;
    /** Si el contacto manda algo que no es texto. */
    soloTexto: string;
    /** El primer mensaje a cada persona: quién responde y qué se guarda. */
    aviso: string;
    /** La confirmación de «borrar mis datos». */
    borrado: string;
  };
  /** Cómo dice el modelo que hizo algo («te reservé», «ya está hecho»). Sin recibo, el verificador de salida no lo deja pasar. */
  afirmaHecho: RegExp;
  /** Preguntas de ejemplo: las usa la prueba de carga. */
  ejemplos: readonly string[];
  consola: {
    subtitulo: string;
    /** El texto del botón que arma los borradores de difusión, si el negocio difunde. */
    redactar?: string;
    /** Rótulo de la pestaña operativa del negocio (por ejemplo «4 · Gestión inmobiliaria»), si declara `paneles`. */
    operacion?: string;
  };
}

/** Una escritura lista para congelar: los argumentos ya resueltos y una frase que la describe. */
export interface PreparacionLista {
  estado: 'lista';
  argumentos: Argumentos;
  resumen: string;
}

/** Si no está lista (ambigua, no encontrada, sin efecto…), vuelve al modelo tal cual para que pregunte o explique. */
export type Preparacion = PreparacionLista | { estado: string; [clave: string]: unknown };

export const estaLista = (p: Preparacion): p is PreparacionLista => p.estado === 'lista';

/** El comprobante de una escritura hecha. */
export interface Recibo {
  id: string;
  funcion: string;
  resumen: string;
  en: string;
}

/** Un botón de enlace externo (Meta `cta_url`) que acompaña una respuesta de lectura cuando aplica. */
export interface EnlaceExterno {
  /** Rótulo del botón (Meta admite hasta 20 caracteres, ej. «Ver propiedad» o «Ver catálogo»). */
  boton: string;
  url: string;
}

/** Un botón de respuesta rápida (hasta 3 por mensaje; el `id` vuelve como `toque`). */
export interface BotonInteractivo {
  id: string;
  texto: string;
}

/** Un menú desplegable nativo de WhatsApp (`list`) para elegir entre varios resultados sin ensuciar el texto. */
export interface ListaInteractiva {
  /** Rótulo del botón que abre el menú (hasta 20 caracteres, ej. «Ver propiedades»). */
  boton: string;
  secciones: {
    titulo: string;
    filas: { id: string; titulo: string; descripcion?: string }[];
  }[];
}

/** Lo que dice el juez de una respuesta del agente. */
export type Veredicto =
  /** No es algo que el juez sepa contestar solo (un saludo): no cuenta como caso. */
  | { aplica: false; motivo: string }
  | {
      aplica: true;
      acuerdo: boolean;
      motivo: string;
      /** La respuesta de la fuente de verdad, para mandar en lugar del borrador si no coincide. */
      respuestaCorrecta: string;
      /** Menú `list` opcional si el resultado trae múltiples opciones seleccionables. */
      lista?: ListaInteractiva;
      /** Botones de acción opcionales (1 a 3) para acompañar una ficha. */
      botones?: BotonInteractivo[];
      textoBotones?: string;
      /** Enlace opcional para adjuntar como botón `cta_url` si el juez reemplaza el borrador. */
      enlace?: EnlaceExterno;
    };

/** Lo que el agente le pide al negocio mientras atiende. */
export interface Negocio {
  /** Una lectura que pidió el modelo. Los argumentos ya pasaron por el esquema de la función. */
  leer(funcion: string, argumentos: Argumentos): Promise<object>;
  /**
   * Compara el borrador del agente con la fuente de verdad del negocio (para la función `juzgada`).
   * Ante la duda, abstenerse (`aplica: false`): una corrección reemplaza lo que sale y le resta a la escalera, así que
   * un juez que no entendió la pregunta hace más daño que uno que no juzga. Abstenerse cuando no reconoce lo que se
   * pregunta (un lugar, un producto), cuando la pregunta no tiene una sola respuesta en la fuente (un ranking, una
   * opinión) o cuando no es del negocio. El núcleo ya no le pasa los turnos sin consulta ni cifra, ni los de otra
   * función (`motivoParaNoJuzgar` en `gobierno.ts`). PRD-086 §13.2.
   */
  juzgar(pregunta: string, borrador: string, hoy: string): Promise<Veredicto>;
  preparar(funcion: string, contactoId: number, argumentos: Argumentos): Promise<Preparacion>;
  ejecutar(funcion: string, contactoId: number, argumentos: Argumentos): Promise<Recibo>;
  /** Resuelve sin IA la fila o botón de acción elegido por el contacto. `null` si el id no es del negocio. */
  seleccionar?(
    id: string,
  ): Promise<{
    texto: string;
    botones?: BotonInteractivo[];
    textoBotones?: string;
    enlace?: EnlaceExterno;
    notaParaElModelo?: string;
  } | null>;
  contactos: {
    /** Da de alta (o encuentra) al contacto de ese teléfono. `nuevo`: es la primera vez que escribe. */
    registrar(telefono: string, nombre: string | null): Promise<{ id: number; nuevo: boolean }>;
    telefono(id: number): Promise<string | null>;
    /** Borra el teléfono del contacto y lo que cuelga de él. */
    borrar(id: number): Promise<void>;
  };
}

/** Un borrador de difusión: el sistema lo arma, queda en la bandeja y el operador lo aprueba, lo edita o lo rechaza. */
export interface BorradorDeDifusion {
  funcion: string;
  /** Uno pendiente por clave: no se apilan dos borradores del mismo tema. */
  clave: string;
  /** Distinto por cada contenido: es la clave de idempotencia del envío. */
  envio: string;
  texto: string;
  destinatarios: number;
  datos: Argumentos;
}

/** Una escritura pública que dispara el operador: avisar algo a muchos contactos a la vez. */
export interface Difusion {
  redactar(): Promise<BorradorDeDifusion[]>;
  destinatarios(funcion: string, datos: Argumentos): Promise<{ id: number; telefono: string }[]>;
  registrar(funcion: string, datos: Argumentos, texto: string, resultado: { destinatarios: number; enviados: number }): Promise<void>;
}

/** El guion del modelo de ensayo (sin red): qué herramienta pide para cada texto y cómo redacta lo que vuelve. */
export interface GuionDeEnsayo {
  pedir(texto: string, ofrecidas: readonly string[]): { llamar: string; argumentos: Argumentos } | { texto: string };
  redactar(funcion: string, resultado: Argumentos): string;
}

export interface EtiquetaDeEstado {
  texto: string;
  tono: 'ok' | 'alerta' | 'malo' | 'info' | 'neutro';
}

export interface AccionDeFila {
  id: string;
  rotulo: string;
  estilo?: 'primario' | 'peligro' | 'normal';
}

export interface ItemDeSeccion {
  id: string;
  titulo: string;
  subtitulo?: string;
  estado?: EtiquetaDeEstado;
  campos: { rotulo: string; valor: string; enlace?: string }[];
  notas?: string;
  acciones?: AccionDeFila[];
}

export interface SeccionOperativa {
  id: string;
  titulo: string;
  pendientes?: number;
  total: number;
  vacio: string;
  items: ItemDeSeccion[];
}

export interface VistaOperativa {
  pendientes: number;
  resumen: { rotulo: string; valor: string | number; detalle?: string }[];
  secciones: SeccionOperativa[];
}

/** Vistas operativas del negocio para la consola (reservas, alertas, catálogo…), agnósticas al rubro. */
export interface PanelesDelNegocio {
  ver(): Promise<VistaOperativa>;
  accion?(seccionId: string, itemId: string, accionId: string): Promise<{ ok: boolean; motivo: string }>;
}

/** Lo que el arranque recibe de `dominio/index.ts`. */
export interface Dominio {
  negocio: Negocio;
  difusion?: Difusion;
  paneles?: PanelesDelNegocio;
  /** Carga o refresca los datos del negocio: al arrancar y cada `cadaMs`. Devuelve si entró algo nuevo (entonces se redactan las difusiones). */
  actualizar?: { cadaMs: number; correr(alArrancar: boolean): Promise<boolean> };
  ensayo?: GuionDeEnsayo;
}
