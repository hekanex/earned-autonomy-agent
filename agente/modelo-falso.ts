/**
 * Un modelo falso y determinista (`GEMINI_MODEL=falso`): para la prueba de carga (T-12) y para ensayar la consola sin
 * gastar Gemini. Entiende lo mínimo: «¿cuántos focos de calor hay en X?», «avisame de X» y «dame de baja de X». No reemplaza a
 * Gemini en la demo.
 */
import { BaseLlm, type LlmRequest, type LlmResponse } from '@google/adk';

const DEPARTAMENTOS = /^(el )?(santa cruz|beni|la paz|pando|cochabamba|tarija|chuquisaca|oruro|potos[ií])$/i;

export class ModeloFalso extends BaseLlm {
  constructor() {
    super({ model: 'falso' });
  }

  async *generateContentAsync(req: LlmRequest): AsyncGenerator<LlmResponse, void> {
    const ultimo = req.contents.at(-1);
    const respuesta = ultimo?.parts?.find((p) => p.functionResponse)?.functionResponse;
    if (respuesta) {
      yield texto(redactar(respuesta.name ?? '', (respuesta.response ?? {}) as Record<string, unknown>));
      return;
    }
    const pedido = /<<<\n([\s\S]*)\n>>>/.exec(ultimo?.parts?.map((p) => p.text ?? '').join('') ?? '')?.[1] ?? '';
    const ofrecidas = Object.keys(req.toolsDict);
    // «focos de calor» no es un lugar: sin esto, «de calor» se tomaba como el lugar pedido. Vale el ÚLTIMO «en/de/para X».
    const limpio = pedido.trim().replace(/\bfocos? de calor\b/gi, 'focos');
    const lugar = /^.*\b(?:en|de|para)\s+([^?¿!.,]+?)\s*[?!.]*$/i.exec(limpio)?.[1]?.trim();
    const argumentos = lugar ? (DEPARTAMENTOS.test(lugar) ? { departamento: lugar } : { provincia: lugar }) : {};
    if (/\b(suscrib\w*|av[ií]same)\b/i.test(pedido) && lugar && ofrecidas.includes('suscribir_alertas')) {
      yield llamar('suscribir_alertas', { provincia: lugar });
    } else if (/\bbaja\b/i.test(pedido) && lugar && ofrecidas.includes('dar_de_baja')) {
      yield llamar('dar_de_baja', { provincia: lugar });
    } else if ((lugar || /\b(focos?|fuegos?|incendios?|detecciones)\b/i.test(pedido)) && ofrecidas.includes('consultar_focos')) {
      yield llamar('consultar_focos', argumentos);
    } else {
      yield texto('Preguntame por focos de calor en una provincia o un departamento de Bolivia.');
    }
  }

  async connect(): Promise<never> {
    throw new Error('el modelo falso no tiene modo en vivo');
  }
}

function redactar(nombre: string, r: Record<string, unknown>): string {
  const estado = r.estado;
  if (nombre === 'consultar_focos' && estado === 'ok') {
    const lugar = r.lugar as { departamento: string; provincia?: string } | null;
    const donde = lugar ? (lugar.provincia ? `la provincia ${lugar.provincia}` : lugar.departamento) : 'Bolivia';
    return `En ${donde} hubo ${String(r.detecciones)} detecciones de focos de calor el ${String(r.fecha)}.\nFuente: ${String(r.fuente)}. Demostración: no es una alerta oficial.`;
  }
  if (estado === 'ambiguo') {
    const opciones = (r.opciones as { departamento: string; provincia?: string }[]).map((o) => o.provincia ?? o.departamento);
    return `¿A cuál te referís: ${opciones.join(' o ')}?`;
  }
  if (estado === 'pendiente_confirmacion') return `¿Querés ${String(r.resumen)}? Confirmá con los botones.`;
  if (estado === 'hecho') return `Hecho. Recibo ${String(r.recibo)}.`;
  if (estado === 'en_revision') return 'Una persona lo va a revisar y te avisamos.';
  if (estado === 'sin_efecto') return `No hace falta: ${String(r.motivo)}.`;
  return 'No encontré eso. Probá con el nombre de una provincia o un departamento.';
}

const texto = (t: string): LlmResponse => ({ content: { role: 'model', parts: [{ text: t }] }, turnComplete: true });
const llamar = (name: string, args: Record<string, unknown>): LlmResponse => ({
  content: { role: 'model', parts: [{ functionCall: { name, args } }] },
});
