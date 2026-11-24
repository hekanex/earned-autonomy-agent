/**
 * El adaptador de PulseChat contra las entregas firmadas de los ejemplos oficiales (los mismos bytes y las mismas firmas
 * que prueban los cinco lenguajes de hekanex/whatsapp-api-examples). Sin red: los envíos usan un fetch falso.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { registroEnMemoria } from './duplicados.js';
import { leerEntrante, leerSobre, type Sobre } from './eventos.js';
import { firmaValida } from './firma.js';
import { crearClientePulseChat, ErrorPulseChat } from './pulsechat.js';
import { crearServidorWebhook } from './servidor-webhook.js';

const firmas = JSON.parse(readFileSync(new URL('./fixtures/firmas.json', import.meta.url), 'utf8')) as {
  secret: string;
  signatures: Record<string, string>;
};
const evento = (nombre: string): Buffer => readFileSync(new URL(`./fixtures/eventos/${nombre}.json`, import.meta.url));
const sobreDe = (nombre: string): Sobre => {
  const s = leerSobre(evento(nombre).toString('utf8'));
  assert.ok(s, nombre);
  return s;
};

test('firma: las entregas de los ejemplos verifican; alterada, sin encabezado o con otro secreto, no', () => {
  for (const [nombre, firma] of Object.entries(firmas.signatures)) assert.ok(firmaValida(evento(nombre), firma, firmas.secret), nombre);
  const firma = firmas.signatures['01-text'];
  const alterado = Buffer.from(evento('01-text').toString('utf8').replace('Hola', 'Chau'));
  assert.equal(firmaValida(alterado, firma, firmas.secret), false, 'cuerpo alterado');
  assert.equal(firmaValida(evento('01-text'), undefined, firmas.secret), false, 'sin encabezado');
  assert.equal(firmaValida(evento('01-text'), firma, 'otro-secreto'), false, 'otro secreto');
  assert.equal(firmaValida(evento('01-text'), 'sha256=abc', firmas.secret), false, 'firma corta');
  assert.equal(firmaValida(evento('01-text'), firma, ''), false, 'sin secreto configurado');
});

test('eventos: texto del sandbox, toque de botón con su id, y lo que no es un mensaje', () => {
  assert.deepEqual(leerEntrante(sobreDe('18-sandbox-text')), {
    linea: 'sandbox',
    telefono: '000000000000',
    nombre: 'Ana',
    mensajeId: 'wamid.IN18',
    respondeA: null,
    tipo: 'texto',
    texto: 'Hola desde el sandbox',
    toque: null,
    tipoOriginal: 'text',
  });
  const toque = leerEntrante(sobreDe('02-button'));
  assert.equal(toque?.tipo, 'toque');
  assert.equal(toque?.linea, 'inst-uuid-1');
  assert.deepEqual(toque?.toque, { id: 'sub_ok', titulo: 'Sí, suscribime' });
  assert.equal(toque?.respondeA, 'wamid.ENVIO1', 'el toque trae el mensaje con los botones');
  assert.equal(leerEntrante(sobreDe('15-sandbox-button'))?.toque?.id, 'sub_no');
  assert.equal(leerEntrante(sobreDe('17-sample')), null, 'una muestra del panel («Probar») nunca se atiende');
  assert.equal(leerEntrante(sobreDe('11-sent')), null, 'message.sent no es un mensaje entrante');
  const imagen = leerEntrante({
    event: 'message.received',
    delivery_id: 'd',
    data: { instance_id: 'sandbox', from: '1', message_id: 'm', type: 'image' },
  });
  assert.equal(imagen?.tipo, 'otro');
  assert.equal(leerSobre('no es json'), null);
  assert.equal(leerSobre('{"event":"message.received"}'), null, 'sin delivery_id no es un sobre del contrato');
  assert.equal(leerEntrante({ event: 'message.received', delivery_id: 'd', data: { from: '1' } }), null, 'datos incompletos');
});

test('duplicados: un mismo message_id se atiende una sola vez', async () => {
  const r = registroEnMemoria(2);
  assert.equal(await r.primeraVez('a'), true);
  assert.equal(await r.primeraVez('a'), false);
  assert.equal(await r.primeraVez('b'), true);
  assert.equal(await r.primeraVez('c'), true); // con tope 2, se olvida el más viejo
  assert.equal(await r.primeraVez('a'), true);
});

test('envíos: el sandbox va a /sandbox/messages y una línea a /instances/:id/messages, con la clave y la idempotencia', async () => {
  const pedidos: { url: string; init: RequestInit }[] = [];
  const falso: typeof fetch = async (url, init) => {
    pedidos.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify({ status: 'sent', delivery_id: 'dlv-1' }), { status: 200 });
  };
  const c = crearClientePulseChat({ clave: 'nx_test_x', base: 'https://api.ejemplo/v1/', fetch: falso });
  assert.deepEqual(await c.enviar('sandbox', '59170000000', { type: 'text', text: 'hola' }, 'respuesta:m1'), { deliveryId: 'dlv-1' });
  await c.enviar('inst-1', '59170000000', { type: 'buttons', text: '¿Sí?', buttons: [{ id: 'a', text: 'Sí' }] });
  await c.enviar('sandbox', '59170000000', { type: 'cta_url', text: 'Ficha disponible', cta_text: 'Ver propiedad en la web oficial', url: 'https://ejemplo.bo/1' });
  assert.equal(pedidos[0]?.url, 'https://api.ejemplo/v1/sandbox/messages');
  assert.equal(pedidos[1]?.url, 'https://api.ejemplo/v1/instances/inst-1/messages');
  const h = new Headers(pedidos[0]?.init.headers);
  assert.equal(h.get('x-api-key'), 'nx_test_x');
  assert.equal(h.get('idempotency-key'), 'respuesta:m1');
  assert.deepEqual(JSON.parse(String(pedidos[0]?.init.body)), { to: '59170000000', type: 'text', text: 'hola' });
  assert.equal(new Headers(pedidos[1]?.init.headers).get('idempotency-key'), null);
  assert.deepEqual(JSON.parse(String(pedidos[2]?.init.body)), {
    to: '59170000000',
    type: 'cta_url',
    text: 'Ficha disponible',
    cta_text: 'Ver propiedad en la ',
    url: 'https://ejemplo.bo/1',
  });
  await c.enviar('sandbox', '59170000000', {
    type: 'list',
    text: 'Elegí una opción',
    button_text: 'Explorar propiedades disponibles',
    sections: [{ title: 'Propiedades destacadas en venta', rows: [{ id: 'item:1', title: '00288 · $us 380.000 Queru Queru', description: 'Casa en Queru Queru' }] }],
  });
  assert.deepEqual(JSON.parse(String(pedidos[3]?.init.body)), {
    to: '59170000000',
    type: 'list',
    text: 'Elegí una opción',
    button_text: 'Explorar propiedades',
    button: 'Explorar propiedades',
    sections: [{ title: 'Propiedades destacadas e', rows: [{ id: 'item:1', title: '00288 · $us 380.000 Quer', description: 'Casa en Queru Queru' }] }],
  });
});

test('envíos: un error trae el status y el código, nunca el cuerpo; un texto largo se corta antes del límite de WhatsApp', async () => {
  const rechazo: typeof fetch = async () =>
    new Response(JSON.stringify({ error: { code: 'sandbox.unauthorized_number', message: 'El 59170000000 no tiene sesión' } }), {
      status: 403,
    });
  await assert.rejects(
    crearClientePulseChat({ clave: 'k', fetch: rechazo }).enviar('sandbox', '59170000000', { type: 'text', text: 'x' }),
    (e: unknown) => e instanceof ErrorPulseChat && e.status === 403 && e.message === 'PulseChat respondió 403 (sandbox.unauthorized_number)',
  );
  let cuerpo = '';
  const eco: typeof fetch = async (_url, init) => {
    cuerpo = String(init?.body);
    return new Response('{}', { status: 200 });
  };
  await crearClientePulseChat({ clave: 'k', fetch: eco }).enviar('sandbox', '1', { type: 'text', text: 'a'.repeat(5000) });
  assert.equal((JSON.parse(cuerpo) as { text: string }).text.length, 4000);
});

test('envíos: el código de unión del sandbox', async () => {
  const falso: typeof fetch = async (url) => {
    assert.equal(String(url), 'https://api-pulsechat.hekanex.com/v1/sandbox/join-code');
    return new Response(JSON.stringify({ join_code: 'ab12', sandbox_number: '59170000001' }), { status: 200 });
  };
  assert.deepEqual(await crearClientePulseChat({ clave: 'k', fetch: falso }).codigoDeUnion(), { codigo: 'ab12', numero: '59170000001' });
});

test('servidor: firma buena → 200 y se atiende; firma mala → 401 y no se atiende; otra ruta → 404; /salud', async () => {
  const atendidos: string[] = [];
  const registro: string[] = [];
  const s = crearServidorWebhook({
    secreto: firmas.secret,
    alRecibir: (sobre) => {
      atendidos.push(sobre.delivery_id);
    },
    registrar: (l) => registro.push(l),
  });
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  try {
    const cuerpo = new Uint8Array(evento('18-sandbox-text')); // los bytes exactos que firmó PulseChat
    const firma = firmas.signatures['18-sandbox-text'] ?? '';
    const ok = await fetch(`${base}/webhook`, { method: 'POST', body: cuerpo, headers: { 'x-pulsechat-signature': firma } });
    assert.equal(ok.status, 200);
    const mala = await fetch(`${base}/webhook`, { method: 'POST', body: cuerpo, headers: { 'x-pulsechat-signature': 'sha256=00' } });
    assert.equal(mala.status, 401);
    const sinFirma = await fetch(`${base}/webhook`, { method: 'POST', body: cuerpo });
    assert.equal(sinFirma.status, 401);
    assert.equal((await fetch(`${base}/otra`, { method: 'POST', body: '{}' })).status, 404);
    assert.equal(await (await fetch(`${base}/salud`)).text(), 'ok');
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(atendidos, ['dlv-18'], 'solo la entrega con firma válida');
    assert.equal(registro.filter((l) => l.includes('firma inválida')).length, 2);
  } finally {
    s.close();
    s.closeAllConnections();
  }
});
