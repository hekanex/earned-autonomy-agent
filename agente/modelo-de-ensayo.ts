/**
 * Un modelo de ensayo, determinista y sin red (`GEMINI_MODEL=falso`): para la prueba de carga (T-12) y para ensayar la
 * consola sin gastar Gemini. Sigue el guion que trae el negocio (`GuionDeEnsayo` en `contrato.ts`): qué herramienta pide
 * para cada texto y cómo redacta lo que vuelve. No reemplaza a Gemini en la demo.
 */
import { BaseLlm, type LlmRequest, type LlmResponse } from '@google/adk';
import type { Argumentos, GuionDeEnsayo } from './contrato.js';

export class ModeloDeEnsayo extends BaseLlm {
  constructor(private readonly guion: GuionDeEnsayo) {
    super({ model: 'falso' });
  }

  async *generateContentAsync(req: LlmRequest): AsyncGenerator<LlmResponse, void> {
    const ultimo = req.contents.at(-1);
    const respuesta = ultimo?.parts?.find((p) => p.functionResponse)?.functionResponse;
    if (respuesta) {
      yield texto(this.guion.redactar(respuesta.name ?? '', (respuesta.response ?? {}) as Argumentos));
      return;
    }
    const pedido = /<<<\n([\s\S]*)\n>>>/.exec(ultimo?.parts?.map((p) => p.text ?? '').join('') ?? '')?.[1] ?? '';
    const r = this.guion.pedir(pedido, Object.keys(req.toolsDict));
    yield 'llamar' in r ? llamar(r.llamar, r.argumentos) : texto(r.texto);
  }

  async connect(): Promise<never> {
    throw new Error('el modelo de ensayo no tiene modo en vivo');
  }
}

const texto = (t: string): LlmResponse => ({ content: { role: 'model', parts: [{ text: t }] }, turnComplete: true });
const llamar = (name: string, args: Argumentos): LlmResponse => ({
  content: { role: 'model', parts: [{ functionCall: { name, args } }] },
});
