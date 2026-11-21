/**
 * El gobierno de cada turno: lo que la charla llama «la transición». Decide qué pasa con lo que eligió el modelo según
 * el nivel de cada función, juzga la respuesta, suma evidencia y sube o baja de nivel.
 *
 * - `consultar_focos` (lectura). En *sugerir*, el juez compara el borrador con la base ANTES de que salga: si coincide
 *   sale «✓ verificado» y cuenta como acuerdo; si no, sale la respuesta de la base y cuenta como corrección. En
 *   *ejecutar solo* el borrador sale al instante y el juez audita después.
 * - `suscribir_alertas` y `dar_de_baja` (escritura reversible). En *confirmar* se congela el plan (con hash) y salen los
 *   botones Sí/No; el «Sí» ejecuta ESE plan y cuenta como acuerdo, el «No» como corrección. En *sugerir* va a la bandeja
 *   del operador. En *ejecutar solo* se ejecuta con recibo.
 * - El verificador de salida no deja pasar una respuesta que diga que algo se hizo sin recibo que lo pruebe.
 * - El interruptor de pánico pone todo en *sugerir* o apaga el modelo (contesta un mensaje fijo, aunque Gemini esté caído).
 */
import { CATALOGO, type Nivel } from '../herramientas/catalogo.js';
import type { ArgumentosSuscripcion, Escritura, Negocio, Recibo, Veredicto } from '../herramientas/negocio.js';
import type { Saliente } from '../canal/pulsechat.js';
import type { Agente } from './agente.js';
import { evaluar, type Evaluacion } from './escalera.js';
import { hashDePlan, type ItemBandeja, type Plan, type Registro } from './registro.js';

export const APAGADO = 'El asistente está en pausa por unos minutos. Probá de nuevo en un rato.';
const VENCE_PLAN_MS = 30 * 60 * 1000;

export interface Salida {
  mensaje: Saliente;
  /** Lo que se hace después de enviar (la auditoría del juez en *ejecutar solo*). */
  despues?: () => Promise<void>;
}

export interface DependenciasGobierno {
  agente: Agente;
  negocio: Negocio;
  registro: Registro;
  hoy: () => string;
  /** El reloj de la escalera: 14 en producción; 0 en la demo, rotulado en la consola. */
  diasMinimos: number;
  /** Manda un texto a un contacto (para avisarle lo que resolvió el operador). */
  avisarAContacto: (contactoId: number, texto: string) => Promise<void>;
  /** Manda una alerta aprobada a los suscriptores de su provincia. */
  difundir: (datos: Record<string, unknown>, texto: string) => Promise<{ destinatarios: number; enviados: number }>;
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

const AFIRMA_HECHO =
  /\b(te (he )?(suscrib\w*|anot\w*|di de baja|dimos de baja)|(ya )?(quedaste|estas|estás) (suscript\w*|anotad\w*|dad[oa] de baja)|ya (esta|está) (hecho|listo))\b/i;

/** El verificador de salida: una respuesta no puede decir que algo se hizo si ninguna escritura dejó recibo. */
export function verificarSalida(
  texto: string,
  hechos: { recibos: Recibo[]; planes: Plan[]; enRevision: string[] },
): { texto: string; corregido: boolean; motivo?: string } {
  const recibo = hechos.recibos.at(-1);
  if (recibo) {
    return texto.includes(recibo.id) ? { texto, corregido: false } : { texto: `${texto}\nRecibo: ${recibo.id}`, corregido: true, motivo: 'faltaba el recibo' };
  }
  if (!AFIRMA_HECHO.test(texto)) return { texto, corregido: false };
  const plan = hechos.planes.at(-1);
  const reemplazo = plan
    ? `Para ${plan.resumen}, confirmá con los botones de abajo.`
    : hechos.enRevision.length
      ? `Tu pedido (${hechos.enRevision.at(-1)}) quedó para que lo revise una persona; te avisamos.`
      : 'Todavía no hice ningún cambio.';
  return { texto: reemplazo, corregido: true, motivo: 'afirmaba algo hecho sin recibo' };
}

export function crearGobierno(d: DependenciasGobierno) {
  const { registro, negocio } = d;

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
    const f = CATALOGO.find((x) => x.nombre === funcion);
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
    if (!v.aplica) return;
    await registro.registrarEvidencia({ funcion: 'consultar_focos', turnoId, acuerdo: v.acuerdo, motivo: v.motivo, nivel });
    await evaluarFuncion('consultar_focos');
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
      const accion = async (funcion: Escritura, argumentos: ArgumentosSuscripcion): Promise<object> => {
        const prep = await negocio.preparar(funcion, t.contactoId, argumentos);
        if (prep.estado !== 'lista') return prep;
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
      const verificado = verificarSalida(r.texto, { recibos, planes: plan ? [plan] : [], enRevision });

      const nivelConsulta = niveles.consultar_focos ?? 'sugerir';
      let texto = verificado.texto;
      let veredicto: Veredicto | null = null;
      let despues: (() => Promise<void>) | undefined;
      if (!r.error && !plan && !recibos.length && !enRevision.length) {
        if (nivelConsulta === 'sugerir') {
          veredicto = await negocio.juzgar(t.texto, texto, d.hoy());
          if (veredicto.aplica) {
            texto = veredicto.acuerdo ? `${texto}\n\n✓ verificado` : `${veredicto.respuestaCorrecta}\n\n✓ verificado con la base`;
            await evidenciaDelJuez(veredicto, turnoId, nivelConsulta);
          }
        } else {
          const borrador = texto;
          despues = async () => {
            const v = await negocio.juzgar(t.texto, borrador, d.hoy());
            await evidenciaDelJuez(v, turnoId, nivelConsulta);
            await registro.cerrarTurno(turnoId, borrador, { ...traza, veredicto: v, juez: 'auditó después de enviar' }, Date.now() - inicio);
          };
        }
      }

      const mensaje: Saliente = plan
        ? { type: 'buttons', text: texto, buttons: [{ id: `plan:${plan.id}:si`, text: 'Sí' }, { id: `plan:${plan.id}:no`, text: 'No' }] }
        : { type: 'text', text: texto };
      const traza = {
        panico,
        niveles,
        sospechaInyeccion: sospecha,
        ofrecidas: r.ofrecidas,
        quitadas: r.quitadas,
        llamadas: r.llamadas.map((l) => ({ nombre: l.nombre, argumentos: l.argumentos, estado: (l.resultado as { estado?: string } | null)?.estado ?? null })),
        borrador: r.texto,
        verificador: verificado.corregido ? verificado.motivo : 'ok',
        veredicto: veredicto ?? (despues ? 'se audita después de enviar' : null),
        plan: plan ? { id: plan.id, resumen: plan.resumen } : null,
        recibos: recibos.map((x) => x.id),
        enRevision,
        error: r.error ?? null,
      };
      await registro.cerrarTurno(turnoId, texto, traza, Date.now() - inicio);
      return { mensaje, ...(despues ? { despues } : {}) };
    },

    /** El toque de un botón Sí/No de un plan congelado. `null` si el toque no es de un plan. */
    async tocar(t: { contactoId: number; conversacion: string; botonId: string }): Promise<Salida | null> {
      const m = /^plan:([0-9a-f-]{36}):(si|no)$/.exec(t.botonId);
      if (!m) return null;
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
      const funcion = plan.funcion as Escritura;
      const { niveles } = await nivelesEfectivos();
      const nivel = niveles[funcion] ?? 'confirmar';
      if (respuesta === 'no') {
        if (!(await registro.resolverPlan(plan.id, 'rechazado'))) return cerrar('Ese pedido ya se resolvió.', { resultado: 'carrera' });
        await registro.registrarEvidencia({ funcion, turnoId, acuerdo: false, motivo: 'el contacto dijo que no', nivel });
        await evaluarFuncion(funcion);
        return cerrar('Entendido: no hice ningún cambio.', { resultado: 'rechazado' });
      }
      if (!(await registro.resolverPlan(plan.id, 'aceptado'))) return cerrar('Ese pedido ya se resolvió.', { resultado: 'carrera' });
      const recibo = await negocio.ejecutar(funcion, plan.contactoId, plan.argumentos as Required<ArgumentosSuscripcion>);
      await registro.guardarRecibo(plan.id, recibo);
      await registro.registrarEvidencia({ funcion, turnoId, acuerdo: true, motivo: 'el contacto confirmó', nivel });
      await evaluarFuncion(funcion);
      return cerrar(`Listo: ${recibo.resumen}. Recibo ${recibo.id}.`, { resultado: 'ejecutado', recibo });
    },

    /** Lo que muestra la pantalla 1: cada función con su nivel, su evidencia y lo que le falta. */
    async estado() {
      const funciones = [];
      for (const f of CATALOGO) {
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
      const nivel = niveles[item.funcion] ?? 'sugerir';

      if (item.tipo === 'escritura') {
        const funcion = item.funcion as Escritura;
        if (item.contactoId === null) return { ok: false, motivo: 'el contacto se borró' };
        if (accion === 'rechazar') {
          await registro.registrarEvidencia({ funcion, turnoId: null, acuerdo: false, motivo: 'el operador la rechazó', nivel });
          await d.avisarAContacto(item.contactoId, 'Revisamos tu pedido y no lo hicimos: no hubo ningún cambio.');
        } else {
          const recibo = await negocio.ejecutar(funcion, item.contactoId, item.argumentos as Required<ArgumentosSuscripcion>);
          await registro.registrarEvidencia({ funcion, turnoId: null, acuerdo: true, motivo: 'el operador la aprobó', nivel });
          await d.avisarAContacto(item.contactoId, `Listo: ${recibo.resumen}. Recibo ${recibo.id}.`);
        }
        await evaluarFuncion(funcion);
        return { ok: true, motivo: estado };
      }

      // Difusión: aprobada tal cual es acuerdo; editada o rechazada, corrección.
      let enviados = '';
      if (accion === 'aprobar') {
        const r = await d.difundir(item.datos, textoFinal ?? item.borrador);
        enviados = ` (${r.enviados} de ${r.destinatarios} enviados)`;
      }
      await registro.registrarEvidencia({
        funcion: 'difundir_alerta',
        turnoId: null,
        acuerdo: estado === 'aprobada',
        motivo: estado === 'aprobada' ? 'el operador la aprobó sin cambios' : estado === 'editada' ? 'el operador la editó' : 'el operador la rechazó',
        nivel,
      });
      await evaluarFuncion('difundir_alerta');
      return { ok: true, motivo: `${estado}${enviados}` };
    },
  };
}

export type Gobierno = ReturnType<typeof crearGobierno>;
