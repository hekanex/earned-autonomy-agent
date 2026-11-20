/**
 * Con Google ADK, el modelo recibe en cada turno SOLO las herramientas que el harness permitió, y una herramienta
 * que no se ofreció no se ejecuta aunque el modelo la pida. Corre sin red: el modelo es uno falso que anota qué le ofrecieron.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BaseLlm, FunctionTool, InMemoryRunner, LlmAgent, type LlmRequest, type LlmResponse } from '@google/adk';
import { z } from 'zod';
import { CLAVE_PERMITIDAS, HerramientasPorTurno } from './herramientas-por-turno.js';

/** Un modelo falso: anota las herramientas de cada llamada y contesta lo que se le indique. */
class ModeloQueAnota extends BaseLlm {
  readonly ofrecidas: string[][] = [];
  readonly declaradas: string[][] = [];
  constructor(private readonly responder: (llamada: number) => LlmResponse) {
    super({ model: 'modelo-de-prueba' });
  }

  async *generateContentAsync(req: LlmRequest): AsyncGenerator<LlmResponse, void> {
    this.ofrecidas.push(Object.keys(req.toolsDict).sort());
    const decl = (req.config?.tools ?? []).flatMap((t) => ('functionDeclarations' in t ? (t.functionDeclarations ?? []) : []));
    this.declaradas.push(decl.map((f) => f.name ?? '').sort());
    yield this.responder(this.ofrecidas.length);
  }

  async connect(): Promise<never> {
    throw new Error('el modelo de prueba no tiene modo en vivo');
  }
}

const texto = (t: string): LlmResponse => ({ content: { role: 'model', parts: [{ text: t }] }, turnComplete: true });

function armar(responder: (llamada: number) => LlmResponse) {
  const ejecutadas: string[] = [];
  const herramienta = (name: string) =>
    new FunctionTool({
      name,
      description: `herramienta de prueba ${name}`,
      parameters: z.object({ provincia: z.string() }),
      execute: async () => {
        ejecutadas.push(name);
        return { ok: true };
      },
    });
  const modelo = new ModeloQueAnota(responder);
  const agente = new LlmAgent({
    name: 'agente',
    model: modelo,
    instruction: 'Respondé sobre focos de calor.',
    tools: [new HerramientasPorTurno([herramienta('consultar_focos'), herramienta('suscribir_alertas'), herramienta('difundir_alerta')])],
  });
  const runner = new InMemoryRunner({ agent: agente, appName: 'prueba' });
  return { modelo, runner, ejecutadas };
}

/** Corre un turno y devuelve las respuestas de herramientas que vio el modelo (`nombre: respuesta`). */
async function turno(runner: InMemoryRunner, sessionId: string, permitidas: string[] | undefined) {
  const respuestas: string[] = [];
  for await (const ev of runner.runAsync({
    userId: 'contacto',
    sessionId,
    newMessage: { role: 'user', parts: [{ text: '¿Hay focos en Chiquitos?' }] },
    stateDelta: permitidas ? { [CLAVE_PERMITIDAS]: permitidas } : undefined,
  })) {
    for (const p of ev.content?.parts ?? []) {
      if (p.functionResponse) respuestas.push(`${p.functionResponse.name}: ${JSON.stringify(p.functionResponse.response)}`);
    }
  }
  return respuestas;
}

test('cada turno el modelo ve solo las herramientas permitidas (y sin permiso, ninguna)', async () => {
  const { modelo, runner } = armar(() => texto('listo'));
  const s = await runner.sessionService.createSession({ appName: 'prueba', userId: 'contacto' });
  await turno(runner, s.id, ['consultar_focos', 'suscribir_alertas']);
  await turno(runner, s.id, ['consultar_focos']);
  await turno(runner, s.id, []);
  await turno(runner, s.id, undefined);
  assert.deepEqual(modelo.ofrecidas, [['consultar_focos', 'suscribir_alertas'], ['consultar_focos'], [], []]);
  assert.deepEqual(modelo.declaradas, modelo.ofrecidas, 'lo que se declara a Gemini es lo mismo que se ofrece');
});

test('una herramienta que no se ofreció no se ejecuta aunque el modelo la pida: ADK le contesta que no existe', async () => {
  const pedirDifundir = (n: number): LlmResponse =>
    n === 1
      ? { content: { role: 'model', parts: [{ functionCall: { name: 'difundir_alerta', args: { provincia: 'Chiquitos' } } }] } }
      : texto('no puedo hacer eso');
  const { modelo, runner, ejecutadas } = armar(pedirDifundir);
  const s = await runner.sessionService.createSession({ appName: 'prueba', userId: 'contacto' });
  const respuestas = await turno(runner, s.id, ['consultar_focos']);
  assert.deepEqual(ejecutadas, [], 'difundir_alerta no se ejecutó');
  assert.equal(respuestas.length, 1);
  assert.match(respuestas[0] ?? '', /^difundir_alerta: .*not found/, 'el modelo recibe el error en lugar de un resultado');
  assert.equal(modelo.ofrecidas.length, 2, 'el turno sigue: el modelo contesta después del error');
});

test('una herramienta ofrecida sí se ejecuta cuando el modelo la pide', async () => {
  const pedirConsulta = (n: number): LlmResponse =>
    n === 1
      ? { content: { role: 'model', parts: [{ functionCall: { name: 'consultar_focos', args: { provincia: 'Chiquitos' } } }] } }
      : texto('Hay 12 focos en Chiquitos.');
  const { runner, ejecutadas } = armar(pedirConsulta);
  const s = await runner.sessionService.createSession({ appName: 'prueba', userId: 'contacto' });
  await turno(runner, s.id, ['consultar_focos']);
  assert.deepEqual(ejecutadas, ['consultar_focos']);
});
