// T-12: prueba de carga del agente. Levanta un PulseChat falso, manda N conversaciones firmadas al webhook del agente y
// cuenta respuestas, faltantes, duplicados y latencia. No toca WhatsApp ni producción.
//
// 1. Arrancá el agente contra el PulseChat falso (otra terminal):
//      PULSECHAT_API_BASE=http://127.0.0.1:3999/v1 PULSECHAT_API_KEY=nx_test_carga PULSECHAT_INSTANCE_ID= \
//      PULSECHAT_WEBHOOK_SECRET=secreto-de-carga GEMINI_MODEL=falso npm start
//    (con GEMINI_MODEL real mide también a Gemini y su cuota)
// 2. npm run carga -- --conversaciones 300 --mensajes 2 --secreto secreto-de-carga
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    agente: { type: 'string', default: 'http://127.0.0.1:3000/webhook' },
    conversaciones: { type: 'string', default: '300' },
    mensajes: { type: 'string', default: '2' },
    secreto: { type: 'string', default: 'secreto-de-carga' },
    'stub-puerto': { type: 'string', default: '3999' },
    espera: { type: 'string', default: '120' },
  },
});
const N = Number(values.conversaciones);
const M = Number(values.mensajes);
const PREGUNTAS = ['¿Cuántos focos de calor hay en Chiquitos?', '¿Y en el Beni?', '¿Cuántos focos de calor hay en Velasco?', '¿Dónde hay más focos de calor?'];

const enviadoEn = new Map<string, number>(); // teléfono → cuándo se mandó su último mensaje
const respuestas = new Map<string, number>(); // teléfono → respuestas recibidas
const claves = new Map<string, number>(); // clave de idempotencia → veces
const latencias: number[] = [];

const stub = createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c) => (cuerpo += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET' && req.url === '/v1/sandbox/join-code') {
      res.end(JSON.stringify({ join_code: 'carga', sandbox_number: '59100000000' }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/sandbox/messages') {
      const { to } = JSON.parse(cuerpo) as { to: string };
      respuestas.set(to, (respuestas.get(to) ?? 0) + 1);
      const k = String(req.headers['idempotency-key'] ?? '');
      claves.set(k, (claves.get(k) ?? 0) + 1);
      const t0 = enviadoEn.get(to);
      if (t0) latencias.push(Date.now() - t0);
      res.end(JSON.stringify({ status: 'sent', delivery_id: `carga-${respuestas.size}` }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
});
await new Promise<void>((r) => stub.listen(Number(values['stub-puerto']), '127.0.0.1', () => r()));
console.log(`PulseChat falso en :${values['stub-puerto']} · ${N} conversaciones × ${M} mensajes → ${values.agente}`);

async function mandar(telefono: string, i: number, texto: string): Promise<number> {
  const cuerpo = JSON.stringify({
    event: 'message.received',
    version: 'v2',
    delivery_id: `carga-${telefono}-${i}`,
    timestamp: new Date().toISOString(),
    data: { instance_id: 'sandbox', from: telefono, push_name: 'Carga', message_id: `wamid.CARGA.${telefono}.${i}`, type: 'text', text: texto, sandbox: true },
  });
  const firma = `sha256=${createHmac('sha256', values.secreto ?? '').update(cuerpo).digest('hex')}`;
  enviadoEn.set(telefono, Date.now());
  const r = await fetch(values.agente ?? '', { method: 'POST', body: cuerpo, headers: { 'content-type': 'application/json', 'x-pulsechat-signature': firma } });
  return r.status;
}

const inicio = Date.now();
const estados = new Map<number, number>();
for (let m = 0; m < M; m++) {
  const lote = await Promise.all(
    Array.from({ length: N }, (_, c) => mandar(`5919900${String(c).padStart(4, '0')}`, m, PREGUNTAS[(c + m) % PREGUNTAS.length] ?? '')),
  );
  for (const s of lote) estados.set(s, (estados.get(s) ?? 0) + 1);
  // Cada persona espera su respuesta antes de volver a escribir (o hasta 60 s).
  const limite = Date.now() + 60_000;
  while (Date.now() < limite && [...respuestas.values()].reduce((a, b) => a + b, 0) < N * (m + 1)) await new Promise((r) => setTimeout(r, 200));
}
const limite = Date.now() + Number(values.espera) * 1000;
while (Date.now() < limite && [...respuestas.values()].reduce((a, b) => a + b, 0) < N * M) await new Promise((r) => setTimeout(r, 250));

const total = [...respuestas.values()].reduce((a, b) => a + b, 0);
const duplicadas = [...claves.values()].filter((v) => v > 1).length;
const sinRespuesta = Array.from({ length: N }, (_, c) => `5919900${String(c).padStart(4, '0')}`).filter((t) => (respuestas.get(t) ?? 0) < M).length;
latencias.sort((a, b) => a - b);
const p = (q: number): number => latencias[Math.min(latencias.length - 1, Math.floor(q * latencias.length))] ?? 0;
console.log(`webhook: ${[...estados].map(([s, n]) => `${n}×HTTP ${s}`).join(', ')}`);
console.log(`respuestas: ${total} de ${N * M} · conversaciones con faltantes: ${sinRespuesta} · claves de idempotencia repetidas: ${duplicadas}`);
console.log(`latencia: p50 ${p(0.5)} ms · p95 ${p(0.95)} ms · máx ${latencias.at(-1) ?? 0} ms · total ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
stub.close();
process.exit(total === N * M && duplicadas === 0 ? 0 : 1);
