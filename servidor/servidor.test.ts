/** La configuración y la atención de cada entrega, con el agente y PulseChat falsos. Sin red ni base. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Agente, Mensaje } from '../agente/agente.js';
import { registroEnMemoria } from '../canal/duplicados.js';
import { leerSobre, type Sobre } from '../canal/eventos.js';
import type { ClientePulseChat, Saliente } from '../canal/pulsechat.js';
import { crearAtencion, enmascarar, idDeConversacion, SOLO_TEXTO } from './atender.js';
import { leerConfiguracion } from './configuracion.js';

const BASE = { GOOGLE_API_KEY: 'g', PULSECHAT_WEBHOOK_SECRET: 's', DATABASE_URL: 'postgres://x' };

test('configuración: sin instancia atiende el sandbox con nx_test_; con instancia, esa línea con nx_live_', () => {
  const sandbox = leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_test_1' });
  assert.equal(sandbox.pulsechat.linea, 'sandbox');
  assert.equal(sandbox.puerto, 3000);
  assert.equal(sandbox.modelo, 'gemini-3.1-flash-lite');
  assert.equal(sandbox.pulsechat.api, 'https://api-pulsechat.hekanex.com/v1');
  const linea = leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_live_1', PULSECHAT_INSTANCE_ID: 'inst-1', PORT: '8080' });
  assert.equal(linea.pulsechat.linea, 'inst-1');
  assert.equal(linea.puerto, 8080);
  assert.throws(() => leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_live_1' }), /el sandbox pide una clave nx_test_/);
  assert.throws(
    () => leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_test_1', PULSECHAT_INSTANCE_ID: 'inst-1' }),
    /una línea real pide una clave nx_live_/,
  );
  assert.throws(() => leerConfiguracion({}), /Faltan variables en \.env: GOOGLE_API_KEY, PULSECHAT_API_KEY, PULSECHAT_WEBHOOK_SECRET, DATABASE_URL/);
});

const evento = (nombre: string): Sobre => {
  const s = leerSobre(readFileSync(new URL(`../canal/fixtures/eventos/${nombre}.json`, import.meta.url), 'utf8'));
  assert.ok(s);
  return s;
};

function armar(linea = 'sandbox') {
  const preguntas: Mensaje[] = [];
  const envios: { linea: string; destino: string; mensaje: Saliente; clave?: string }[] = [];
  const registro: string[] = [];
  const agente: Agente = {
    async responder(m) {
      preguntas.push(m);
      return { texto: 'respuesta del agente', ofrecidas: ['consultar_focos'], quitadas: [], usadas: ['consultar_focos'] };
    },
  };
  const pulsechat: ClientePulseChat = {
    async enviar(l, destino, mensaje, clave) {
      envios.push({ linea: l, destino, mensaje, ...(clave ? { clave } : {}) });
      return { deliveryId: 'dlv-respuesta' };
    },
    async codigoDeUnion() {
      return { codigo: 'x', numero: null };
    },
  };
  const atender = crearAtencion({ linea, agente, pulsechat, procesados: registroEnMemoria(), registrar: (l) => registro.push(l) });
  return { atender, preguntas, envios, registro };
}

test('atención: un texto del sandbox va al agente y la respuesta sale por el sandbox, una sola vez', async () => {
  const { atender, preguntas, envios, registro } = armar();
  await atender(evento('18-sandbox-text'));
  await atender(evento('18-sandbox-text')); // el reintento de la misma entrega
  assert.deepEqual(preguntas, [
    {
      conversacion: idDeConversacion('000000000000'),
      texto: 'Hola desde el sandbox',
      quien: 'contacto',
      identidadConocida: true,
      canalConBotones: true,
    },
  ]);
  assert.deepEqual(envios, [
    { linea: 'sandbox', destino: '000000000000', mensaje: { type: 'text', text: 'respuesta del agente' }, clave: 'respuesta:wamid.IN18' },
  ]);
  assert.ok(registro.some((l) => l.includes('entrega repetida')));
  assert.ok(registro.every((l) => !l.includes('000000000000') && !l.includes('Hola desde')), 'sin teléfonos ni textos en el registro');
});

test('atención: lo que llega de otra línea del tenant no se atiende', async () => {
  const { atender, preguntas, envios, registro } = armar('sandbox');
  await atender(evento('01-text')); // inst-uuid-1: una línea real del mismo tenant
  assert.equal(preguntas.length + envios.length, 0);
  assert.match(registro[0] ?? '', /otra línea \(instancia inst-uui\): ignorado/);
  const deLaLinea = armar('inst-uuid-1');
  await deLaLinea.atender(evento('01-text'));
  assert.equal(deLaLinea.envios[0]?.linea, 'inst-uuid-1', 'el agente de esa línea sí la atiende');
  await deLaLinea.atender(evento('18-sandbox-text'));
  assert.equal(deLaLinea.envios.length, 1, 'y no atiende el sandbox');
});

test('atención: las muestras del panel, los otros eventos y lo que no es texto', async () => {
  const { atender, preguntas, envios } = armar('inst-uuid-1');
  await atender(evento('17-sample'));
  await atender(evento('11-sent'));
  assert.equal(envios.length, 0);
  await atender({
    event: 'message.received',
    delivery_id: 'd-img',
    data: { instance_id: 'inst-uuid-1', from: '000000000000', message_id: 'wamid.IMG', type: 'image' },
  });
  assert.equal(preguntas.length, 0, 'una imagen no llega al modelo');
  assert.deepEqual(envios[0]?.mensaje, { type: 'text', text: SOLO_TEXTO });
  await atender(evento('02-button'));
  assert.equal(preguntas[0]?.texto, 'Sí, suscribime', 'un toque llega con el título del botón');
});

test('registro: las tiras de dígitos largas no salen', () => {
  assert.equal(enmascarar('falló el envío a 59170000000 (código 131047)'), 'falló el envío a # (código 131047)');
});
