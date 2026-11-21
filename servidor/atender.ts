/**
 * Qué hace el agente con cada entrega del webhook: atiende solo los mensajes de SU línea, una sola vez cada uno, y
 * responde por la misma línea. En el registro no quedan teléfonos ni textos.
 */
import { createHash } from 'node:crypto';
import type { Agente } from '../agente/agente.js';
import type { RegistroDeMensajes } from '../canal/duplicados.js';
import { leerEntrante, type Sobre } from '../canal/eventos.js';
import type { ClientePulseChat } from '../canal/pulsechat.js';

export const SOLO_TEXTO = 'Por ahora solo leo texto. Preguntame por focos de calor en un departamento o una provincia de Bolivia.';

export interface Dependencias {
  /** `sandbox` o el id de la instancia que atiende este agente. */
  linea: string;
  agente: Agente;
  pulsechat: ClientePulseChat;
  procesados: RegistroDeMensajes;
  registrar: (linea: string) => void;
}

export function crearAtencion(d: Dependencias): (sobre: Sobre) => Promise<void> {
  return async (sobre) => {
    const e = leerEntrante(sobre);
    if (!e) {
      d.registrar(`${sobre.event}: no es un mensaje para atender`);
      return;
    }
    if (e.linea !== d.linea) {
      d.registrar(`mensaje de otra línea (${e.linea === 'sandbox' ? 'sandbox' : `instancia ${e.linea.slice(0, 8)}`}): ignorado`);
      return;
    }
    if (!(await d.procesados.primeraVez(e.mensajeId))) {
      d.registrar(`entrega repetida (${sobre.delivery_id}): ignorada`);
      return;
    }

    const conversacion = idDeConversacion(e.telefono);
    const inicio = Date.now();
    let texto: string;
    let detalle: string;
    if (e.tipo === 'otro') {
      texto = SOLO_TEXTO;
      detalle = `${e.tipoOriginal}: respuesta fija`;
    } else {
      const r = await d.agente.responder({
        conversacion,
        texto: e.texto,
        quien: 'contacto',
        identidadConocida: true, // el teléfono lo puso el webhook
        canalConBotones: true,
      });
      texto = r.texto;
      const quitadas = r.quitadas.map((q) => `${q.nombre}:${q.motivo}`).join(',');
      detalle = `ofrecidas=[${r.ofrecidas.join(',')}] usadas=[${r.usadas.join(',')}] quitadas=[${quitadas}]`;
      if (r.error) detalle += ` error=${enmascarar(r.error)}`;
    }
    const enviado = await d.pulsechat.enviar(e.linea, e.telefono, { type: 'text', text: texto }, `respuesta:${e.mensajeId}`);
    const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
    d.registrar(`conv ${conversacion.slice(0, 8)} ${e.tipo}: ${detalle} → respondido en ${segundos} s (delivery ${enviado.deliveryId ?? '?'})`);
  };
}

/** Un id estable por contacto que no es el teléfono. */
export function idDeConversacion(telefono: string): string {
  return createHash('sha256').update(`conversacion:${telefono}`).digest('hex').slice(0, 24);
}

/** Por si un mensaje de error trae un teléfono: las tiras de 7 o más dígitos salen como #. */
export function enmascarar(s: string): string {
  return s.replace(/\d{7,}/g, '#').slice(0, 300);
}
