/**
 * Los eventos del webhook `v2` de PulseChat y el mensaje entrante que le interesa al agente. El contrato completo y
 * ejemplos en otros lenguajes: https://github.com/hekanex/whatsapp-api-examples
 */
import { z } from 'zod';

const sobre = z.object({
  event: z.string(),
  version: z.string().optional(),
  delivery_id: z.string(),
  timestamp: z.string().optional(),
  data: z.unknown().optional(),
});

/** Una entrega del webhook: el evento y sus datos, todavía sin interpretar. */
export type Sobre = z.infer<typeof sobre>;

const datosEntrante = z.object({
  /** `sandbox`, o el id de la instancia (la línea) por la que llegó. */
  instance_id: z.string().min(1),
  from: z.string().min(1),
  push_name: z.string().nullish(),
  message_id: z.string().min(1),
  type: z.string(),
  text: z.string().nullish(),
  /** Las entregas de prueba del panel («Probar») traen `sample: true`: nunca se atienden. */
  sample: z.boolean().optional(),
  context: z.object({ message_id: z.string() }).nullish(),
  interactive: z.object({ kind: z.string(), id: z.string(), title: z.string().nullish() }).nullish(),
});

export interface Entrante {
  /** `sandbox` o el id de la instancia: se responde por la misma línea. */
  linea: string;
  /** Lo fija el webhook; ningún texto del mensaje lo cambia. */
  telefono: string;
  nombre: string | null;
  mensajeId: string;
  /** El mensaje nuestro al que responde (un toque de botón trae el del mensaje con los botones). */
  respondeA: string | null;
  tipo: 'texto' | 'toque' | 'otro';
  /** El texto escrito, o el título del botón tocado. */
  texto: string;
  toque: { id: string; titulo: string } | null;
  /** El `type` de WhatsApp (`text`, `interactive`, `image`…). */
  tipoOriginal: string;
}

/** El cuerpo de una entrega ya verificada. `null` si no es un sobre del contrato. */
export function leerSobre(cuerpo: string): Sobre | null {
  let json: unknown;
  try {
    json = JSON.parse(cuerpo);
  } catch {
    return null;
  }
  const r = sobre.safeParse(json);
  return r.success ? r.data : null;
}

/** El mensaje que escribió una persona. `null` para cualquier otro evento y para las muestras del panel. */
export function leerEntrante(s: Sobre): Entrante | null {
  if (s.event !== 'message.received') return null;
  const r = datosEntrante.safeParse(s.data);
  if (!r.success || r.data.sample === true) return null;
  const d = r.data;
  const toque = d.type === 'interactive' && d.interactive ? { id: d.interactive.id, titulo: d.interactive.title ?? '' } : null;
  return {
    linea: d.instance_id,
    telefono: d.from,
    nombre: d.push_name ?? null,
    mensajeId: d.message_id,
    respondeA: d.context?.message_id ?? null,
    tipo: d.type === 'text' ? 'texto' : toque ? 'toque' : 'otro',
    texto: toque ? toque.titulo || (d.text ?? '') : (d.text ?? ''),
    toque,
    tipoOriginal: d.type,
  };
}
