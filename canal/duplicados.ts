/**
 * Un mensaje de WhatsApp se atiende una sola vez. PulseChat reintenta una entrega si no recibe un 2xx, y una entrega
 * repetida no puede producir una segunda respuesta. Se registra por `message_id`, en la base (sobrevive a un reinicio).
 */
import type { Base } from '../base/postgres.js';

export interface RegistroDeMensajes {
  /** `true` la primera vez que se ve ese mensaje; `false` las siguientes. */
  primeraVez(mensajeId: string): Promise<boolean>;
}

export function registroEnBase(base: Base): RegistroDeMensajes {
  return {
    async primeraVez(mensajeId) {
      const r = await base.query('INSERT INTO mensajes_procesados (mensaje_id) VALUES ($1) ON CONFLICT DO NOTHING', [mensajeId]);
      return r.rowCount === 1;
    },
  };
}

/** Para las pruebas: lo mismo, en memoria y con tope. */
export function registroEnMemoria(maximo = 10_000): RegistroDeMensajes {
  const vistos = new Set<string>();
  return {
    async primeraVez(mensajeId) {
      if (vistos.has(mensajeId)) return false;
      vistos.add(mensajeId);
      if (vistos.size > maximo) {
        const masViejo = vistos.values().next().value;
        if (masViejo !== undefined) vistos.delete(masViejo);
      }
      return true;
    },
  };
}
