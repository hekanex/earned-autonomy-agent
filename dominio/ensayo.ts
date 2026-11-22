/**
 * El guion del modelo de ensayo para este negocio (`GEMINI_MODEL=falso`): entiende lo mínimo, «¿cuántos focos de calor hay
 * en X?», «avisame de X» y «dame de baja de X», y redacta lo que devuelven las herramientas. Lo usan la prueba de carga y
 * la compuerta de CI. No reemplaza a Gemini en la demo.
 */
import type { GuionDeEnsayo } from '../agente/contrato.js';

const DEPARTAMENTOS = /^(el )?(santa cruz|beni|la paz|pando|cochabamba|tarija|chuquisaca|oruro|potos[ií])$/i;

export const GUION: GuionDeEnsayo = {
  pedir(pedido, ofrecidas) {
    // «focos de calor» no es un lugar: sin esto, «de calor» se tomaba como el lugar pedido. Vale el ÚLTIMO «en/de/para X».
    const limpio = pedido.trim().replace(/\bfocos? de calor\b/gi, 'focos');
    const lugar = /^.*\b(?:en|de|para)\s+([^?¿!.,]+?)\s*[?!.]*$/i.exec(limpio)?.[1]?.trim();
    const argumentos = lugar ? (DEPARTAMENTOS.test(lugar) ? { departamento: lugar } : { provincia: lugar }) : {};
    if (/\b(suscrib\w*|av[ií]same)\b/i.test(pedido) && lugar && ofrecidas.includes('suscribir_alertas')) {
      return { llamar: 'suscribir_alertas', argumentos: { provincia: lugar } };
    }
    if (/\bbaja\b/i.test(pedido) && lugar && ofrecidas.includes('dar_de_baja')) {
      return { llamar: 'dar_de_baja', argumentos: { provincia: lugar } };
    }
    if ((lugar || /\b(focos?|fuegos?|incendios?|detecciones)\b/i.test(pedido)) && ofrecidas.includes('consultar_focos')) {
      return { llamar: 'consultar_focos', argumentos };
    }
    return { texto: 'Preguntame por focos de calor en una provincia o un departamento de Bolivia.' };
  },

  redactar(nombre, r) {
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
  },
};
