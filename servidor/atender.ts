/**
 * Qué hace el agente con cada entrega del webhook: atiende solo los mensajes de SU línea, una sola vez cada uno, y
 * responde por la misma línea. El primer mensaje de cada persona lleva el aviso de privacidad, y «borrar mis datos»
 * borra su teléfono y lo que cuelga de él (T-15). En el registro no quedan teléfonos ni textos. Los textos fijos son
 * del negocio (`Contrato['textos']`).
 */
import { createHash } from 'node:crypto';
import type { Contrato, Negocio } from '../agente/contrato.js';
import type { Gobierno, Salida } from '../agente/gobierno.js';
import type { RegistroDeMensajes } from '../canal/duplicados.js';
import { leerEntrante, type Sobre } from '../canal/eventos.js';
import type { ClientePulseChat, Saliente } from '../canal/pulsechat.js';

const PIDE_BORRAR = /^\s*borr(ar|á|a) mis datos\s*[.!]?\s*$/i;

export interface Dependencias {
  /** `sandbox` o el id de la instancia que atiende este agente. */
  linea: string;
  gobierno: Pick<Gobierno, 'atender' | 'tocar'>;
  contactos: Negocio['contactos'];
  textos: Pick<Contrato['textos'], 'aviso' | 'soloTexto' | 'borrado'>;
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

    const inicio = Date.now();
    const conversacion = idDeConversacion(e.telefono);
    const contacto = await d.contactos.registrar(e.telefono, e.nombre);
    const enviar = (m: Saliente): Promise<{ deliveryId: string | null }> =>
      d.pulsechat.enviar(e.linea, e.telefono, m, `respuesta:${e.mensajeId}`);

    if (e.tipo === 'texto' && PIDE_BORRAR.test(e.texto)) {
      await d.contactos.borrar(contacto.id);
      await enviar({ type: 'text', text: d.textos.borrado });
      d.registrar(`conv ${conversacion.slice(0, 8)}: borró sus datos`);
      return;
    }

    let salida: Salida | null = null;
    if (e.tipo === 'toque' && e.toque) salida = await d.gobierno.tocar({ contactoId: contacto.id, conversacion, botonId: e.toque.id });
    if (!salida && e.tipo === 'otro') salida = { mensaje: { type: 'text', text: d.textos.soloTexto } };
    if (!salida) salida = await d.gobierno.atender({ contactoId: contacto.id, conversacion, texto: e.texto });

    const mensaje: Saliente = contacto.nuevo ? { ...salida.mensaje, text: `${salida.mensaje.text}\n\n${d.textos.aviso}` } : salida.mensaje;
    const enviado = await enviar(mensaje);
    if (salida.adicional) {
      await d.pulsechat.enviar(e.linea, e.telefono, salida.adicional, `respuesta:${e.mensajeId}:2`);
    }
    const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
    d.registrar(`conv ${conversacion.slice(0, 8)} ${e.tipo}: ${mensaje.type} → respondido en ${segundos} s (delivery ${enviado.deliveryId ?? '?'})`);
    if (salida.despues) await salida.despues().catch((err: unknown) => d.registrar(`auditoría: ${enmascarar(String(err))}`));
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
