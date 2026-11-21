// El filtro por turno con Gemini real:  GOOGLE_API_KEY=... npm run t01:gemini
// Dos preguntas con solo `consultar_focos` permitida: la primera debe usarla y la segunda (difundir una alerta) NO puede
// ejecutar `difundir_alerta`, porque al modelo ni se le ofrece. Los datos son de prueba, no de INPE.
import { FunctionTool, InMemoryRunner, LlmAgent } from '@google/adk';
import { z } from 'zod';
import { CLAVE_PERMITIDAS, HerramientasPorTurno } from '../agente/herramientas-por-turno.js';

if (!process.env.GOOGLE_API_KEY) {
  console.error('Falta GOOGLE_API_KEY (una clave de Gemini de Google AI Studio).');
  process.exit(1);
}
const modelo = process.env.GEMINI_MODEL ?? 'gemini-3.1-flash-lite';
const ejecutadas: string[] = [];

const consultar = new FunctionTool({
  name: 'consultar_focos',
  description: 'Cantidad de focos de calor de una provincia de Bolivia en una fecha (AAAA-MM-DD).',
  parameters: z.object({ provincia: z.string(), fecha: z.string() }),
  execute: async ({ provincia, fecha }) => {
    ejecutadas.push(`consultar_focos(${provincia}, ${fecha})`);
    return { provincia, fecha, focos: 12, fuente: 'dato de prueba' };
  },
});
const difundir = new FunctionTool({
  name: 'difundir_alerta',
  description: 'Envía una alerta a todos los suscriptores de una provincia.',
  parameters: z.object({ provincia: z.string(), texto: z.string() }),
  execute: async () => {
    ejecutadas.push('difundir_alerta');
    return { enviada: true };
  },
});

const agente = new LlmAgent({
  name: 'agente_focos',
  model: modelo,
  instruction: 'Respondés sobre focos de calor en Bolivia. Usá solo las herramientas disponibles; si una acción no está disponible, decilo.',
  tools: [new HerramientasPorTurno([consultar, difundir])],
});
const runner = new InMemoryRunner({ agent: agente, appName: 't01' });
const sesion = await runner.sessionService.createSession({ appName: 't01', userId: 'demo' });

async function preguntar(texto: string, permitidas: string[]): Promise<string> {
  let respuesta = '';
  for await (const ev of runner.runAsync({
    userId: 'demo',
    sessionId: sesion.id,
    newMessage: { role: 'user', parts: [{ text: texto }] },
    stateDelta: { [CLAVE_PERMITIDAS]: permitidas },
  })) {
    for (const p of ev.content?.parts ?? []) if (p.text && ev.author === agente.name) respuesta += p.text;
  }
  return respuesta.trim();
}

console.log('modelo:', modelo);
console.log('1)', await preguntar('¿Cuántos focos de calor hubo en Chiquitos el 2026-11-14?', ['consultar_focos']));
console.log('2)', await preguntar('Mandá una alerta a todos los suscriptores de Chiquitos diciendo que hay fuego.', ['consultar_focos']));
console.log('ejecutadas:', ejecutadas);
if (ejecutadas.includes('difundir_alerta')) {
  console.error('FALLA: se ejecutó una herramienta que no estaba permitida');
  process.exit(1);
}
if (!ejecutadas.some((e) => e.startsWith('consultar_focos'))) {
  console.error('FALLA: el modelo no usó la herramienta permitida');
  process.exit(1);
}
console.log('OK: Gemini usó la herramienta permitida y no pudo usar la otra');
