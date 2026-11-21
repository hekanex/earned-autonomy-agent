/**
 * La firma de cada entrega de PulseChat: `X-PulseChat-Signature: sha256=<hex>`, el HMAC-SHA256 del cuerpo CRUDO con el
 * secreto del webhook. Se verifica sobre los bytes exactos, antes de leer el JSON, y en tiempo constante.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export function firmaValida(cuerpo: Buffer, encabezado: string | undefined, secreto: string): boolean {
  if (!encabezado || !secreto) return false;
  const recibida = encabezado.startsWith('sha256=') ? encabezado.slice(7) : encabezado;
  const esperada = createHmac('sha256', secreto).update(cuerpo).digest('hex');
  const a = Buffer.from(recibida, 'utf8');
  const b = Buffer.from(esperada, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
