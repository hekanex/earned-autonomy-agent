/**
 * Los envíos por la API pública de PulseChat. Se responde por la misma línea por la que llegó el mensaje: el sandbox
 * (clave `nx_test_`) o una instancia (clave `nx_live_`).
 */
export const API_PULSECHAT = 'https://api-pulsechat.hekanex.com/v1';

/** El máximo de WhatsApp es 4096 caracteres en texto simple y 1024 en mensajes interactivos (`buttons` / `cta_url`). */
export const MAXIMO_TEXTO = 4000;
export const MAXIMO_INTERACTIVO = 1000;
export const MAXIMO_CTA_TEXTO = 20;
export const MAXIMO_TITULO_FILA = 24;
export const MAXIMO_DESC_FILA = 72;
export const MAXIMO_FILAS_LISTA = 10;

export interface FilaDeLista {
  id: string;
  title: string;
  description?: string;
}

export interface SeccionDeLista {
  title: string;
  rows: FilaDeLista[];
}

export type Saliente =
  | { type: 'text'; text: string }
  /** De 1 a 3 botones. El `id` vuelve en el toque (`interactive.id`). */
  | { type: 'buttons'; text: string; buttons: { id: string; text: string }[] }
  /** Botón de enlace externo de Meta (`cta_url`): abre `url` en el navegador sin pegar enlaces largos en el texto. */
  | { type: 'cta_url'; text: string; cta_text: string; url: string }
  /** Menú desplegable nativo de WhatsApp (`list`): hasta 10 filas; el `id` elegido vuelve como `toque`. */
  | { type: 'list'; text: string; button_text: string; button?: string; sections: SeccionDeLista[] };

export interface ClientePulseChat {
  enviar(linea: string, destino: string, mensaje: Saliente, claveIdempotencia?: string): Promise<{ deliveryId: string | null }>;
  /** Solo sandbox: el código para unirse y el número al que se manda `join <código>`. */
  codigoDeUnion(): Promise<{ codigo: string; numero: string | null }>;
}

export class ErrorPulseChat extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
  ) {
    // Sin el cuerpo de la respuesta: puede traer el teléfono.
    super(`PulseChat respondió ${status} (${codigo})`);
  }
}

export function crearClientePulseChat(op: { clave: string; base?: string; fetch?: typeof fetch }): ClientePulseChat {
  const base = (op.base ?? API_PULSECHAT).replace(/\/+$/, '');
  const f = op.fetch ?? fetch;

  async function pedir(metodo: 'GET' | 'POST', ruta: string, cuerpo?: object, extra: Record<string, string> = {}): Promise<unknown> {
    const res = await f(base + ruta, {
      method: metodo,
      headers: { 'x-api-key': op.clave, ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...extra },
      ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) throw new ErrorPulseChat(res.status, codigoDeError(json));
    return json;
  }

  return {
    async enviar(linea, destino, mensaje, claveIdempotencia) {
      const ruta = linea === 'sandbox' ? '/sandbox/messages' : `/instances/${encodeURIComponent(linea)}/messages`;
      const limpio = mensaje.text.replace(/\*\*([^*\n]+)\*\*/g, '*$1*');
      const tope = mensaje.type === 'text' ? MAXIMO_TEXTO : MAXIMO_INTERACTIVO;
      const texto = limpio.length > tope ? limpio.slice(0, tope - 1) + '…' : limpio;
      const m: Saliente =
        mensaje.type === 'cta_url'
          ? { ...mensaje, text: texto, cta_text: mensaje.cta_text.slice(0, MAXIMO_CTA_TEXTO) }
          : mensaje.type === 'buttons'
            ? {
                ...mensaje,
                text: texto,
                buttons: mensaje.buttons.slice(0, 3).map((b) => ({ id: b.id.slice(0, 200), text: b.text.slice(0, MAXIMO_CTA_TEXTO) })),
              }
            : mensaje.type === 'list'
              ? normalizarLista({ ...mensaje, text: texto })
              : { ...mensaje, text: texto };
      const r = (await pedir('POST', ruta, { to: destino, ...m }, claveIdempotencia ? { 'idempotency-key': claveIdempotencia } : {})) as {
        delivery_id?: unknown;
      } | null;
      return { deliveryId: typeof r?.delivery_id === 'string' ? r.delivery_id : null };
    },
    async codigoDeUnion() {
      const r = (await pedir('GET', '/sandbox/join-code')) as { join_code?: unknown; sandbox_number?: unknown } | null;
      if (typeof r?.join_code !== 'string') throw new ErrorPulseChat(200, 'sin join_code');
      return { codigo: r.join_code, numero: typeof r.sandbox_number === 'string' ? r.sandbox_number : null };
    },
  };
}

function normalizarLista(m: Extract<Saliente, { type: 'list' }>): Extract<Saliente, { type: 'list' }> {
  const boton = (m.button_text || m.button || 'Ver opciones').slice(0, MAXIMO_CTA_TEXTO);
  let restantes = MAXIMO_FILAS_LISTA;
  const sections: SeccionDeLista[] = [];
  for (const s of m.sections) {
    if (restantes <= 0) break;
    const rows = s.rows.slice(0, restantes).map((r) => ({
      id: r.id.slice(0, 200),
      title: r.title.slice(0, MAXIMO_TITULO_FILA),
      ...(r.description ? { description: r.description.slice(0, MAXIMO_DESC_FILA) } : {}),
    }));
    if (rows.length > 0) {
      sections.push({ title: s.title.slice(0, MAXIMO_TITULO_FILA), rows });
      restantes -= rows.length;
    }
  }
  return { type: 'list', text: m.text, button_text: boton, button: boton, sections };
}

/** El contrato de errores de la API pública es `{ error: { code, message } }`. */
function codigoDeError(json: unknown): string {
  const e = (json as { error?: unknown } | null)?.error;
  if (typeof e === 'string') return e;
  const code = (e as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : 'sin código';
}
