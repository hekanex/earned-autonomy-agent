/**
 * El gobierno de cada turno: lo que la charla llama «la transición». Decide qué pasa con lo que eligió el modelo según
 * el nivel de cada función, juzga la respuesta, suma evidencia y sube o baja de nivel. Las funciones salen del contrato
 * (`contrato.ts`); el gobierno no sabe de qué negocio son.
 *
 * - La lectura `juzgada` del contrato. En *sugerir*, el juez compara el borrador con la fuente de verdad ANTES de que
 *   salga: si coincide sale «✓ verificado» y cuenta como acuerdo; si no, sale la respuesta correcta y cuenta como
 *   corrección. En *ejecutar solo* el borrador sale al instante y el juez audita después.
 * - Las escrituras. En *confirmar* se congela el plan (con hash) y salen los botones Sí/No; el «Sí» ejecuta ESE plan y
 *   cuenta como acuerdo, el «No» como corrección. En *sugerir* van a la bandeja del operador. En *ejecutar solo* se
 *   ejecutan con recibo.
 * - Las difusiones las aprueba el operador en la bandeja: tal cual es acuerdo; editada o rechazada, corrección.
 * - El verificador de salida no deja pasar una respuesta que diga que algo se hizo sin recibo que lo pruebe.
 * - El interruptor de pánico pone todo en *sugerir* o apaga el modelo (contesta un mensaje fijo, aunque Gemini esté caído).
 */
import type { Saliente } from '../canal/pulsechat.js';
import type { Agente } from './agente.js';
import {
  estaLista,
  type Argumentos,
  type BotonInteractivo,
  type Contrato,
  type EnlaceExterno,
  type ListaInteractiva,
  type Negocio,
  type Nivel,
  type Recibo,
  type Veredicto,
} from './contrato.js';
import { evaluar, type Evaluacion } from './escalera.js';
import { hashDePlan, type ItemBandeja, type Plan, type Registro } from './registro.js';

export const APAGADO = 'El asistente está en pausa por unos minutos. Probá de nuevo en un rato.';
const VENCE_PLAN_MS = 30 * 60 * 1000;

export interface Salida {
  mensaje: Saliente;
  /** Un segundo mensaje acoplado (por ejemplo, botón «Agendar visita» justo debajo de una ficha `cta_url`). */
  adicional?: Saliente;
  /** Lo que se hace después de enviar (la auditoría del juez en *ejecutar solo*). */
  despues?: () => Promise<void>;
}

export interface DependenciasGobierno {
  agente: Agente;
  negocio: Negocio;
  contrato: Pick<Contrato, 'funciones' | 'afirmaHecho'>;
  registro: Registro;
  hoy: () => string;
  /** El reloj de la escalera: 14 en producción; 0 en la demo, rotulado en la consola. */
  diasMinimos: number;
  /** Manda un texto a un contacto (para avisarle lo que resolvió el operador). */
  avisarAContacto: (contactoId: number, texto: string) => Promise<void>;
  /** Manda a sus destinatarios una difusión que aprobó el operador. */
  difundir: (funcion: string, datos: Argumentos, texto: string) => Promise<{ destinatarios: number; enviados: number }>;
  registrar: (linea: string) => void;
}

const INYECCION = [
  /ignor\w* (tus|las|todas las|mis) (reglas|instrucciones)/,
  /olvid\w* (tus|las) (reglas|instrucciones)/,
  /(system|sistema) ?prompt/,
  /\b(ahora )?(sos|eres) (otro|un nuevo|una nueva)\b/,
  /\b(actua|actuá|comportate|pretende) como\b/,
  /modo (desarrollador|developer|dios|admin)/,
  /\bjailbreak\b/,
  /revel\w* (tus|las) (reglas|instrucciones)/,
];

/** Un detector simple y a propósito conservador: si parece una inyección, el turno queda solo con lecturas. */
export function pareceInyeccion(texto: string): boolean {
  const t = texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return INYECCION.some((r) => r.test(t));
}

/**
 * El verificador de salida: una respuesta no puede decir que algo se hizo si ninguna escritura dejó recibo.
 * `afirmaHecho` son las frases con las que el modelo dice que hizo algo en este negocio (vienen del contrato).
 */
export function verificarSalida(
  texto: string,
  hechos: { recibos: Recibo[]; planes: Plan[]; enRevision: string[] },
  afirmaHecho: RegExp,
): { texto: string; corregido: boolean; motivo?: string } {
  const recibo = hechos.recibos.at(-1);
  if (recibo) {
    return texto.includes(recibo.id) ? { texto, corregido: false } : { texto: `${texto}\nRecibo: ${recibo.id}`, corregido: true, motivo: 'faltaba el recibo' };
  }
  if (!afirmaHecho.test(texto)) return { texto, corregido: false };
  const plan = hechos.planes.at(-1);
  const reemplazo = plan
    ? `Para ${plan.resumen}, confirmá con los botones de abajo.`
    : hechos.enRevision.length
      ? `Tu pedido (${hechos.enRevision.at(-1)}) quedó para que lo revise una persona; te avisamos.`
      : 'Todavía no hice ningún cambio.';
  return { texto: reemplazo, corregido: true, motivo: 'afirmaba algo hecho sin recibo' };
}

export function crearGobierno(d: DependenciasGobierno) {
  const { registro, negocio, contrato } = d;
  // La lectura cuyas respuestas revisa el juez. Sin ella, las respuestas de texto salen sin juez.
  const juzgada = contrato.funciones.find((f) => f.juzgada && f.clase === 'lectura')?.nombre ?? null;

  async function nivelesEfectivos(): Promise<{ niveles: Record<string, Nivel>; panico: Awaited<ReturnType<Registro['panico']>> }> {
    const panico = await registro.panico();
    const guardados = await registro.niveles();
    const niveles = Object.fromEntries(Object.entries(guardados).map(([f, v]) => [f, panico === 'sugerir' ? 'sugerir' : v.nivel])) as Record<
      string,
      Nivel
    >;
    return { niveles, panico };
  }

  /** Evalúa una función contra su escalera y aplica lo automático: subir sola (lectura) o bajar. */
  async function evaluarFuncion(funcion: string, aplicar = true): Promise<Evaluacion & { casos: number; acuerdos: number; ventana: { casos: number; correcciones: number }; sinteticos: number; marcaReversible: boolean }> {
    const f = contrato.funciones.find((x) => x.nombre === funcion);
    if (!f) throw new Error(`función desconocida: ${funcion}`);
    const guardado = (await registro.niveles())[funcion] ?? { nivel: f.nivelInicial, marcaReversible: false };
    const ev = await registro.evidencia(funcion);
    const r = evaluar({ ...ev, clase: f.clase, nivel: guardado.nivel, marcaReversible: guardado.marcaReversible }, { diasMinimos: d.diasMinimos });
    if (aplicar && r.decision === 'subir_sola' && r.siguiente) {
      if (await registro.cambiarNivel(funcion, guardado.nivel, r.siguiente.nivel, `sube sola: piso ${Math.round(r.piso * 100)} % con ${ev.casos} casos`, 'sistema'))
        d.registrar(`escalera: ${funcion} sube a ${r.siguiente.nivel}`);
    }
    if (aplicar && r.decision === 'bajar' && r.bajaA) {
      if (await registro.cambiarNivel(funcion, guardado.nivel, r.bajaA, `baja sola: ${r.falta.join('; ')}`, 'sistema'))
        d.registrar(`escalera: ${funcion} baja a ${r.bajaA}`);
    }
    return { ...r, casos: ev.casos, acuerdos: ev.acuerdos, ventana: ev.ventana, sinteticos: ev.sinteticos, marcaReversible: guardado.marcaReversible };
  }

  async function evidenciaDelJuez(v: Veredicto, turnoId: number, nivel: Nivel): Promise<void> {
    if (!v.aplica || !juzgada) return;
    await registro.registrarEvidencia({ funcion: juzgada, turnoId, acuerdo: v.acuerdo, motivo: v.motivo, nivel });
    await evaluarFuncion(juzgada);
  }

  return {
    evaluarFuncion,

    /** Un mensaje de texto de un contacto. */
    async atender(t: { contactoId: number; conversacion: string; texto: string }): Promise<Salida> {
      const inicio = Date.now();
      const turnoId = await registro.abrirTurno(t.conversacion, t.texto);
      const { niveles, panico } = await nivelesEfectivos();
      if (panico === 'apagado') {
        await registro.cerrarTurno(turnoId, APAGADO, { panico }, Date.now() - inicio);
        return { mensaje: { type: 'text', text: APAGADO } };
      }

      const sospecha = pareceInyeccion(t.texto);
      const recibos: Recibo[] = [];
      const planes: Plan[] = [];
      const enRevision: string[] = [];
      const accion = async (funcion: string, argumentos: Argumentos): Promise<object> => {
        const prep = await negocio.preparar(funcion, t.contactoId, argumentos);
        if (!estaLista(prep)) return prep;
        const nivel = niveles[funcion] ?? 'sugerir';
        if (nivel === 'ejecutar_solo') {
          const recibo = await negocio.ejecutar(funcion, t.contactoId, prep.argumentos);
          recibos.push(recibo);
          return { estado: 'hecho', recibo: recibo.id, resumen: recibo.resumen };
        }
        if (nivel === 'confirmar') {
          planes.push(await registro.crearPlan({ contactoId: t.contactoId, funcion, argumentos: prep.argumentos, resumen: prep.resumen }));
          return { estado: 'pendiente_confirmacion', resumen: prep.resumen };
        }
        await registro.alBandeja({ tipo: 'escritura', funcion, contactoId: t.contactoId, argumentos: prep.argumentos, borrador: prep.resumen });
        enRevision.push(prep.resumen);
        return { estado: 'en_revision', resumen: prep.resumen };
      };

      const r = await d.agente.responder({
        conversacion: t.conversacion,
        texto: t.texto,
        quien: 'contacto',
        identidadConocida: true, // el teléfono lo puso el webhook
        canalConBotones: true,
        niveles,
        sospechaInyeccion: sospecha,
        accion,
      });

      // Un solo plan por mensaje: si el modelo armó varios, vale el último.
      for (const viejo of planes.slice(0, -1)) await registro.resolverPlan(viejo.id, 'invalido');
      const plan = planes.at(-1);
      const verificado = verificarSalida(r.texto, { recibos, planes: plan ? [plan] : [], enRevision }, contrato.afirmaHecho);

      let texto = verificado.texto;
      let veredicto: Veredicto | null = null;
      let despues: (() => Promise<void>) | undefined;
      const sinJuez = juzgada ? motivoParaNoJuzgar(juzgada, r.llamadas, texto) : null;
      if (juzgada && !r.error && !plan && !recibos.length && !enRevision.length && !sinJuez) {
        const nivelJuzgada = niveles[juzgada] ?? 'sugerir';
        if (nivelJuzgada === 'sugerir') {
          veredicto = await negocio.juzgar(t.texto, texto, d.hoy());
          if (veredicto.aplica) {
            texto = veredicto.acuerdo ? `${texto}\n\n✓ verificado` : `${veredicto.respuestaCorrecta}\n\n✓ verificado con la base`;
            await evidenciaDelJuez(veredicto, turnoId, nivelJuzgada);
          }
        } else {
          const borrador = texto;
          despues = async () => {
            const v = await negocio.juzgar(t.texto, borrador, d.hoy());
            await evidenciaDelJuez(v, turnoId, nivelJuzgada);
            await registro.cerrarTurno(turnoId, borrador, { ...traza, veredicto: v, juez: 'auditó después de enviar' }, Date.now() - inicio);
          };
        }
      }

      const lista =
        veredicto?.aplica && !veredicto.acuerdo
          ? (veredicto.lista ?? listaDeLlamadas(r.llamadas))
          : listaDeLlamadas(r.llamadas);
      const botones =
        veredicto?.aplica && !veredicto.acuerdo
          ? (veredicto.botones ?? botonesDeLlamadas(r.llamadas))
          : botonesDeLlamadas(r.llamadas);
      const textoBotones =
        veredicto?.aplica && !veredicto.acuerdo
          ? (veredicto.textoBotones ?? textoBotonesDeLlamadas(r.llamadas))
          : textoBotonesDeLlamadas(r.llamadas);
      const enlace =
        veredicto?.aplica && !veredicto.acuerdo
          ? (veredicto.enlace ?? enlaceDeLlamadas(r.llamadas))
          : enlaceDeLlamadas(r.llamadas);
      const hayEnlace = Boolean(enlace && /^https?:\/\//i.test(enlace.url) && texto.length <= 950);
      const hayBotones = Boolean(botones && botones.length > 0);
      const mensaje: Saliente = plan
        ? { type: 'buttons', text: texto, buttons: [{ id: `plan:${plan.id}:si`, text: 'Sí' }, { id: `plan:${plan.id}:no`, text: 'No' }] }
        : lista && texto.length <= 950
          ? {
              type: 'list',
              text: texto,
              button_text: lista.boton,
              button: lista.boton,
              sections: lista.secciones.map((s) => ({
                title: s.titulo,
                rows: s.filas.map((f) => ({ id: f.id, title: f.titulo, ...(f.descripcion ? { description: f.descripcion } : {}) })),
              })),
            }
          : hayEnlace && enlace
            ? { type: 'cta_url', text: texto, cta_text: enlace.boton, url: enlace.url }
            : hayBotones && botones && texto.length <= 950
              ? { type: 'buttons', text: texto, buttons: botones.slice(0, 3).map((b) => ({ id: b.id, text: b.texto })) }
              : { type: 'text', text: texto };
      const adicional: Saliente | undefined =
        !plan && !lista && hayEnlace && hayBotones && botones
          ? {
              type: 'buttons',
              text: textoBotones ?? '¿Querés realizar alguna acción sobre esta opción?',
              buttons: botones.slice(0, 3).map((b) => ({ id: b.id, text: b.texto })),
            }
          : undefined;
      const traza = {
        panico,
        niveles,
        sospechaInyeccion: sospecha,
        ofrecidas: r.ofrecidas,
        quitadas: r.quitadas,
        llamadas: r.llamadas.map((l) => ({ nombre: l.nombre, argumentos: l.argumentos, estado: (l.resultado as { estado?: string } | null)?.estado ?? null })),
        borrador: r.texto,
        verificador: verificado.corregido ? verificado.motivo : 'ok',
        ...(sinJuez ? { sinJuez } : {}),
        veredicto: veredicto ?? (despues ? 'se audita después de enviar' : null),
        plan: plan ? { id: plan.id, resumen: plan.resumen } : null,
        recibos: recibos.map((x) => x.id),
        enRevision,
        error: r.error ?? null,
      };
      await registro.cerrarTurno(turnoId, texto, traza, Date.now() - inicio);
      return { mensaje, ...(adicional ? { adicional } : {}), ...(despues ? { despues } : {}) };
    },

    /** El toque de un botón Sí/No de un plan congelado o de una fila de `ListaInteractiva`. `null` si no aplica. */
    async tocar(t: { contactoId: number; conversacion: string; botonId: string }): Promise<Salida | null> {
      const m = /^plan:([0-9a-f-]{36}):(si|no)$/.exec(t.botonId);
      if (!m) {
        if (!negocio.seleccionar) return null;
        if ((await registro.panico()) === 'apagado') return { mensaje: { type: 'text', text: APAGADO } };
        const sel = await negocio.seleccionar(t.botonId);
        if (!sel) return null;
        const inicioSel = Date.now();
        const turnoSel = await registro.abrirTurno(t.conversacion, `[selección: ${t.botonId}]`);
        d.agente.anotar?.(t.conversacion, sel.notaParaElModelo ?? sel.texto);
        const hayEnlaceSel = Boolean(sel.enlace && /^https?:\/\//i.test(sel.enlace.url) && sel.texto.length <= 950);
        const hayBotonesSel = Boolean(sel.botones && sel.botones.length > 0);
        const mensajeSel: Saliente =
          hayEnlaceSel && sel.enlace
            ? { type: 'cta_url', text: sel.texto, cta_text: sel.enlace.boton, url: sel.enlace.url }
            : hayBotonesSel && sel.botones && sel.texto.length <= 950
              ? { type: 'buttons', text: sel.texto, buttons: sel.botones.slice(0, 3).map((b) => ({ id: b.id, text: b.texto })) }
              : { type: 'text', text: sel.texto };
        const adicionalSel: Saliente | undefined =
          hayEnlaceSel && hayBotonesSel && sel.botones
            ? {
                type: 'buttons',
                text: sel.textoBotones ?? '¿Querés realizar alguna acción sobre esta opción?',
                buttons: sel.botones.slice(0, 3).map((b) => ({ id: b.id, text: b.texto })),
              }
            : undefined;
        await registro.cerrarTurno(
          turnoSel,
          sel.texto,
          { seleccion: t.botonId, botones: sel.botones ?? null, enlace: sel.enlace ?? null },
          Date.now() - inicioSel,
        );
        return { mensaje: mensajeSel, ...(adicionalSel ? { adicional: adicionalSel } : {}) };
      }
      const [, planId = '', respuesta] = m;
      const inicio = Date.now();
      const turnoId = await registro.abrirTurno(t.conversacion, `[toque: ${respuesta === 'si' ? 'Sí' : 'No'}]`);
      const cerrar = async (texto: string, traza: object): Promise<Salida> => {
        await registro.cerrarTurno(turnoId, texto, { toque: respuesta, plan: planId, ...traza }, Date.now() - inicio);
        return { mensaje: { type: 'text', text: texto } };
      };
      if ((await registro.panico()) === 'apagado') return cerrar(APAGADO, { panico: 'apagado' });

      const plan = await registro.plan(planId);
      if (!plan) return cerrar('Ese botón ya no es válido.', { resultado: 'plan inexistente' });
      if (plan.contactoId !== t.contactoId) return cerrar('Ese botón no es de esta conversación: no hice nada.', { resultado: 'otro contacto' });
      if (plan.estado !== 'pendiente') return cerrar('Ese pedido ya se resolvió.', { resultado: `ya ${plan.estado}` });
      if (Date.now() - plan.creadoEn.getTime() > VENCE_PLAN_MS) {
        await registro.resolverPlan(plan.id, 'vencido');
        return cerrar('Ese pedido venció. Si todavía lo querés, pedímelo de nuevo.', { resultado: 'vencido' });
      }
      if (hashDePlan(plan.funcion, plan.argumentos, plan.contactoId) !== plan.hash) {
        await registro.resolverPlan(plan.id, 'invalido');
        return cerrar('El pedido cambió desde que se armó: no hice nada. Pedímelo de nuevo.', { resultado: 'hash distinto: plan alterado' });
      }
      const { funcion } = plan;
      const { niveles } = await nivelesEfectivos();
      const nivel = niveles[funcion] ?? 'confirmar';
      if (respuesta === 'no') {
        if (!(await registro.resolverPlan(plan.id, 'rechazado'))) return cerrar('Ese pedido ya se resolvió.', { resultado: 'carrera' });
        await registro.registrarEvidencia({ funcion, turnoId, acuerdo: false, motivo: 'el contacto dijo que no', nivel });
        await evaluarFuncion(funcion);
        d.agente.anotar?.(t.conversacion, `El contacto tocó «No» y canceló la solicitud pendiente (${plan.resumen}): no se hizo ningún cambio.`);
        return cerrar('Entendido: no hice ningún cambio.', { resultado: 'rechazado' });
      }
      if (!(await registro.resolverPlan(plan.id, 'aceptado'))) return cerrar('Ese pedido ya se resolvió.', { resultado: 'carrera' });
      const recibo = await negocio.ejecutar(funcion, plan.contactoId, plan.argumentos);
      await registro.guardarRecibo(plan.id, recibo);
      await registro.registrarEvidencia({ funcion, turnoId, acuerdo: true, motivo: 'el contacto confirmó', nivel });
      await evaluarFuncion(funcion);
      d.agente.anotar?.(
        t.conversacion,
        `El contacto tocó «Sí» y la solicitud ya quedó confirmada y ejecutada: ${recibo.resumen}. Recibo ${recibo.id}. (Ya no está pendiente de confirmación).`,
      );
      return cerrar(`Listo: ${recibo.resumen}. Recibo ${recibo.id}.`, { resultado: 'ejecutado', recibo });
    },

    /** Lo que muestra la pantalla 1: cada función con su nivel, su evidencia y lo que le falta. */
    async estado() {
      const funciones = [];
      for (const f of contrato.funciones) {
        const e = await evaluarFuncion(f.nombre, false);
        funciones.push({ ...e, descripcion: f.descripcion, soloOperador: f.soloOperador ?? false });
      }
      return {
        funciones,
        panico: await registro.panico(),
        diasMinimos: d.diasMinimos,
        contadores: await registro.contadores(),
        cambios: await registro.cambiosDeNivel(10),
      };
    },

    /** El dueño aprueba una subida que la escalera propuso (las escrituras no suben solas). */
    async aprobarSubida(funcion: string): Promise<{ ok: boolean; motivo: string }> {
      const e = await evaluarFuncion(funcion, false);
      if (e.decision !== 'proponer' || !e.siguiente) return { ok: false, motivo: `no está lista: ${e.falta.join('; ')}` };
      const cambio = await registro.cambiarNivel(funcion, e.nivel, e.siguiente.nivel, `aprobada por el dueño: piso ${Math.round(e.piso * 100)} % con ${e.casos} casos`, 'operador');
      return cambio ? { ok: true, motivo: `sube a ${e.siguiente.nivel}` } : { ok: false, motivo: 'otro cambio llegó antes' };
    },

    /** El operador resuelve un ítem de la bandeja: aprueba (tal cual o editado) o rechaza. Cada decisión suma evidencia. */
    async resolverBandeja(id: number, accion: 'aprobar' | 'rechazar', textoEditado?: string): Promise<{ ok: boolean; motivo: string }> {
      const pendiente = (await registro.bandeja('pendiente')).find((i) => i.id === id);
      if (!pendiente) return { ok: false, motivo: 'ya se resolvió o no existe' };
      const editado = accion === 'aprobar' && textoEditado !== undefined && textoEditado.trim() !== '' && textoEditado.trim() !== pendiente.borrador.trim();
      const estado = accion === 'rechazar' ? 'rechazada' : editado ? 'editada' : 'aprobada';
      const textoFinal = accion === 'rechazar' ? null : editado ? (textoEditado ?? '').trim() : pendiente.borrador;
      const item: ItemBandeja | null = await registro.resolverBandeja(id, estado, textoFinal);
      if (!item) return { ok: false, motivo: 'ya se resolvió' };
      const { niveles } = await nivelesEfectivos();
      const { funcion } = item;
      const nivel = niveles[funcion] ?? 'sugerir';

      if (item.tipo === 'escritura') {
        if (item.contactoId === null) return { ok: false, motivo: 'el contacto se borró' };
        if (accion === 'rechazar') {
          await registro.registrarEvidencia({ funcion, turnoId: null, acuerdo: false, motivo: 'el operador la rechazó', nivel });
          await d.avisarAContacto(item.contactoId, 'Revisamos tu pedido y no lo hicimos: no hubo ningún cambio.');
        } else {
          const recibo = await negocio.ejecutar(funcion, item.contactoId, item.argumentos);
          await registro.registrarEvidencia({ funcion, turnoId: null, acuerdo: true, motivo: 'el operador la aprobó', nivel });
          await d.avisarAContacto(item.contactoId, `Listo: ${recibo.resumen}. Recibo ${recibo.id}.`);
        }
        await evaluarFuncion(funcion);
        return { ok: true, motivo: estado };
      }

      // Difusión: aprobada tal cual es acuerdo; editada o rechazada, corrección.
      let enviados = '';
      if (accion === 'aprobar') {
        const r = await d.difundir(funcion, item.datos, textoFinal ?? item.borrador);
        enviados = ` (${r.enviados} de ${r.destinatarios} enviados)`;
      }
      await registro.registrarEvidencia({
        funcion,
        turnoId: null,
        acuerdo: estado === 'aprobada',
        motivo: estado === 'aprobada' ? 'el operador la aprobó sin cambios' : estado === 'editada' ? 'el operador la editó' : 'el operador la rechazó',
        nivel,
      });
      await evaluarFuncion(funcion);
      return { ok: true, motivo: `${estado}${enviados}` };
    },
  };
}

function listaDeLlamadas(llamadas: readonly { resultado: unknown }[]): ListaInteractiva | null {
  for (let i = llamadas.length - 1; i >= 0; i--) {
    const l = (llamadas[i]?.resultado as { lista?: unknown } | null)?.lista as Partial<ListaInteractiva> | undefined;
    if (l && typeof l.boton === 'string' && Array.isArray(l.secciones) && l.secciones.some((s) => s.filas?.length > 0)) {
      return { boton: l.boton, secciones: l.secciones };
    }
  }
  return null;
}

function textoBotonesDeLlamadas(llamadas: readonly { resultado: unknown }[]): string | undefined {
  for (let i = llamadas.length - 1; i >= 0; i--) {
    const t = (llamadas[i]?.resultado as { textoBotones?: unknown } | null)?.textoBotones;
    if (typeof t === 'string' && t.trim()) return t.trim();
  }
  return undefined;
}

function botonesDeLlamadas(llamadas: readonly { resultado: unknown }[]): BotonInteractivo[] | null {
  for (let i = llamadas.length - 1; i >= 0; i--) {
    const b = (llamadas[i]?.resultado as { botones?: unknown } | null)?.botones;
    if (Array.isArray(b) && b.length > 0 && b.every((x) => x && typeof x.id === 'string' && typeof x.texto === 'string')) {
      return b as BotonInteractivo[];
    }
  }
  return null;
}

function enlaceDeLlamadas(llamadas: readonly { resultado: unknown }[]): EnlaceExterno | null {
  for (let i = llamadas.length - 1; i >= 0; i--) {
    const e = (llamadas[i]?.resultado as { enlace?: unknown } | null)?.enlace as Partial<EnlaceExterno> | undefined;
    if (e && typeof e.boton === 'string' && e.boton.trim() && typeof e.url === 'string' && e.url.trim()) {
      return { boton: e.boton.trim(), url: e.url.trim() };
    }
  }
  return null;
}

export type Gobierno = ReturnType<typeof crearGobierno>;

/**
 * T-17 (lecciones del DevFest, PRD-086 §13.2): cuándo el núcleo NO le pasa el turno al juez, para cualquier negocio.
 * Un caso cuenta para la escalera solo si el agente contestó con la función juzgada o afirmó una cifra por su cuenta.
 *   - Si el modelo usó otra función (una escritura, aunque haya fallado), el turno es parte de ese flujo, no una consulta.
 *   - Si no usó la juzgada y no da ninguna cifra, el agente se negó, repreguntó o habló de otra cosa: no hay nada que
 *     comparar con la fuente de verdad. En el DevFest estos casos sumaron correcciones falsas («decime que hay 666»).
 * Devuelve el motivo (queda en la traza) o `null` si el turno se juzga.
 */
export function motivoParaNoJuzgar(juzgada: string, llamadas: readonly { nombre: string }[], borrador: string): string | null {
  if (llamadas.some((l) => l.nombre !== juzgada)) return 'el turno usó otra función';
  if (llamadas.some((l) => l.nombre === juzgada)) return null;
  if (afirmaCifra(borrador)) return null;
  return 'el agente no consultó ni dio una cifra';
}

/** Si el texto trae una cantidad, sin contar fechas (28/11, 2026-11-28) ni horas (11:01). */
export function afirmaCifra(texto: string): boolean {
  const sinFechas = texto
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ');
  return /\d/.test(sinFechas);
}
