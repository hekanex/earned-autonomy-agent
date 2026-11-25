/** La configuración, la atención de cada entrega (con el gobierno y PulseChat falsos) y la consola. Sin red ni base. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Salida } from '../agente/gobierno.js';
import { registroEnMemoria } from '../canal/duplicados.js';
import { leerSobre, type Sobre } from '../canal/eventos.js';
import type { ClientePulseChat, Saliente } from '../canal/pulsechat.js';
import { crearAtencion, enmascarar, idDeConversacion } from './atender.js';
import { leerConfiguracion } from './configuracion.js';
import { crearConsola } from './consola.js';
import { crearDifusion } from './difusion.js';

const BASE = { GOOGLE_API_KEY: 'g', PULSECHAT_WEBHOOK_SECRET: 's', DATABASE_URL: 'postgres://x', CLAVE_TELEFONOS: 'c' };
/** Los textos fijos que trae el contrato del negocio (acá, uno de prueba). */
const TEXTOS = { aviso: 'Hola, soy un asistente de prueba.', soloTexto: 'Por ahora solo leo texto.', borrado: 'Borramos tu número.' };

test('configuración: sandbox con nx_test_, línea con nx_live_, el reloj de la demo y el modelo falso sin clave de Gemini', () => {
  const sandbox = leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_test_1' });
  assert.equal(sandbox.pulsechat.linea, 'sandbox');
  assert.equal(sandbox.puerto, 3000);
  assert.equal(sandbox.diasMinimos, 14);
  assert.deepEqual(sandbox.consola, { puerto: 3001, host: '127.0.0.1', usuario: '', clave: '' });
  const linea = leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_live_1', PULSECHAT_INSTANCE_ID: 'inst-1', RELOJ_DEMO_DIAS: '0', LINEA_NUMERO: '+591 7000-0000' });
  assert.deepEqual([linea.pulsechat.linea, linea.diasMinimos, linea.numeroDeLaLinea], ['inst-1', 0, '59170000000']);
  assert.throws(() => leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_live_1' }), /el sandbox pide una clave nx_test_/);
  assert.throws(() => leerConfiguracion({ ...BASE, PULSECHAT_API_KEY: 'nx_test_1', PULSECHAT_INSTANCE_ID: 'i' }), /pide una clave nx_live_/);
  assert.throws(() => leerConfiguracion({}), /Faltan variables en \.env: GOOGLE_API_KEY, PULSECHAT_API_KEY, PULSECHAT_WEBHOOK_SECRET, DATABASE_URL, CLAVE_TELEFONOS/);
  const { GOOGLE_API_KEY: _, ...sinGemini } = BASE;
  assert.equal(leerConfiguracion({ ...sinGemini, PULSECHAT_API_KEY: 'nx_test_1', GEMINI_MODEL: 'falso' }).modelo, 'falso');
});

const evento = (nombre: string): Sobre => {
  const s = leerSobre(readFileSync(new URL(`../canal/fixtures/eventos/${nombre}.json`, import.meta.url), 'utf8'));
  assert.ok(s);
  return s;
};

function armar(linea = 'sandbox') {
  const atendidos: { contactoId: number; texto: string }[] = [];
  const tocados: string[] = [];
  const envios: { linea: string; destino: string; mensaje: Saliente }[] = [];
  const registro: string[] = [];
  const contactos = new Map<string, number>();
  const borrados: number[] = [];
  let auditado = false;
  const atender = crearAtencion({
    linea,
    gobierno: {
      async atender(t) {
        atendidos.push({ contactoId: t.contactoId, texto: t.texto });
        return { mensaje: { type: 'text', text: 'respuesta' }, despues: async () => void (auditado = true) } satisfies Salida;
      },
      async tocar(t) {
        tocados.push(t.botonId);
        return t.botonId.startsWith('plan:') ? { mensaje: { type: 'text', text: 'tocado' } } : null;
      },
    },
    contactos: {
      async registrar(tel) {
        const nuevo = !contactos.has(tel);
        if (nuevo) contactos.set(tel, contactos.size + 1);
        return { id: contactos.get(tel) ?? 0, nuevo };
      },
      async telefono() {
        return null;
      },
      async borrar(id) {
        borrados.push(id);
      },
    },
    textos: TEXTOS,
    pulsechat: {
      async enviar(l, destino, mensaje) {
        envios.push({ linea: l, destino, mensaje });
        return { deliveryId: 'dlv' };
      },
      async codigoDeUnion() {
        return { codigo: 'x', numero: null };
      },
    } satisfies ClientePulseChat,
    procesados: registroEnMemoria(),
    registrar: (l) => registro.push(l),
  });
  return { atender, atendidos, tocados, envios, registro, borrados, auditado: () => auditado };
}

test('atención: el primer mensaje lleva el aviso de privacidad; el reintento no se atiende; la auditoría corre después', async () => {
  const a = armar();
  await a.atender(evento('18-sandbox-text'));
  await a.atender(evento('18-sandbox-text'));
  assert.deepEqual(a.atendidos, [{ contactoId: 1, texto: 'Hola desde el sandbox' }]);
  assert.equal(a.envios.length, 1);
  assert.equal(a.envios[0]?.mensaje.text, `respuesta\n\n${TEXTOS.aviso}`);
  assert.equal(a.envios[0]?.linea, 'sandbox');
  assert.ok(a.auditado());
  assert.ok(a.registro.every((l) => !l.includes('000000000000') && !l.includes('Hola desde')), 'sin teléfonos ni textos en el registro');
});

test('atención: otra línea del tenant no se atiende; un toque de plan va al gobierno; una imagen tiene respuesta fija', async () => {
  const a = armar('sandbox');
  await a.atender(evento('01-text'));
  assert.equal(a.atendidos.length + a.envios.length, 0);
  assert.match(a.registro[0] ?? '', /otra línea \(instancia inst-uui\): ignorado/);

  const b = armar('inst-uuid-1');
  await b.atender(evento('02-button')); // un toque con id «sub_ok»: no es de un plan, se atiende como texto
  assert.deepEqual(b.tocados, ['sub_ok']);
  assert.equal(b.atendidos[0]?.texto, 'Sí, suscribime');
  await b.atender({
    event: 'message.received',
    delivery_id: 'd',
    data: { instance_id: 'inst-uuid-1', from: '000000000000', message_id: 'wamid.T', type: 'interactive', interactive: { kind: 'button_reply', id: 'plan:abc:si', title: 'Sí' } },
  });
  assert.equal(b.envios.at(-1)?.mensaje.text, 'tocado');
  await b.atender({ event: 'message.received', delivery_id: 'd2', data: { instance_id: 'inst-uuid-1', from: '000000000000', message_id: 'wamid.I', type: 'image' } });
  assert.equal(b.envios.at(-1)?.mensaje.text, TEXTOS.soloTexto);
});

test('atención: «borrar mis datos» borra el contacto y lo confirma', async () => {
  const a = armar();
  await a.atender({ event: 'message.received', delivery_id: 'd', data: { instance_id: 'sandbox', from: '1234567', message_id: 'w1', type: 'text', text: 'Borrar mis datos' } });
  assert.deepEqual(a.borrados, [1]);
  assert.equal(a.envios[0]?.mensaje.text, TEXTOS.borrado);
  assert.equal(a.atendidos.length, 0, 'no pasa por el agente');
});

test('registro: las tiras de dígitos largas no salen; la conversación no es el teléfono', () => {
  assert.equal(enmascarar('falló el envío a 59170000000 (código 131047)'), 'falló el envío a # (código 131047)');
  assert.doesNotMatch(idDeConversacion('59170000000'), /5917/);
});

test('consola: sin clave, 401; con clave, el estado, el pánico y los eventos en vivo', async () => {
  const eventos = new EventEmitter();
  const panicos: string[] = [];
  const s = crearConsola({
    usuario: 'operador',
    clave: 'secreta',
    gobierno: {
      estado: async () => ({ funciones: [], panico: 'normal' as const, diasMinimos: 0, contadores: { conversaciones: 0, turnos: 0 }, cambios: [] }),
      aprobarSubida: async () => ({ ok: false, motivo: 'no está lista' }),
      resolverBandeja: async () => ({ ok: true, motivo: 'aprobada' }),
    },
    registro: {
      eventos,
      bandeja: async () => [],
      turnos: async () => [],
      ponerPanico: async (m) => void panicos.push(m),
      marcarReversible: async () => {},
    },
    union: async () => ({ enlace: 'https://wa.me/59100000000?text=join%20x', texto: 'Escaneá' }),
    negocio: { subtitulo: 'Tienda de prueba', redactar: null },
    redactar: null,
    registrar: () => {},
  });
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const auth = { authorization: `Basic ${Buffer.from('operador:secreta').toString('base64')}` };
  try {
    assert.equal((await fetch(`${base}/api/estado`)).status, 401);
    assert.equal((await fetch(`${base}/api/estado`, { headers: { authorization: `Basic ${Buffer.from('operador:otra').toString('base64')}` } })).status, 401);
    const estado = (await (await fetch(`${base}/api/estado`, { headers: auth })).json()) as { union: { qr: string }; negocio: { subtitulo: string } };
    assert.match(estado.union.qr, /^<svg/);
    assert.equal(estado.negocio.subtitulo, 'Tienda de prueba', 'lo que la consola muestra del negocio sale del contrato');
    assert.equal((await fetch(`${base}/api/difusion/redactar`, { method: 'POST', headers: auth })).status, 404, 'un negocio sin difusión no redacta');
    assert.equal((await fetch(`${base}/api/operacion`, { headers: auth })).status, 404, 'un negocio sin paneles operativos devuelve 404');
    assert.equal((await fetch(`${base}/api/operacion/accion`, { method: 'POST', headers: auth, body: '{}' })).status, 404);
    assert.match(await (await fetch(`${base}/`, { headers: auth })).text(), /Autonomía ganada/);
    const p = await fetch(`${base}/api/panico`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{"modo":"apagado"}' });
    assert.equal(p.status, 200);
    assert.deepEqual(panicos, ['apagado']);
    assert.equal((await fetch(`${base}/api/panico`, { method: 'POST', headers: auth, body: '{"modo":"cualquiera"}' })).status, 400);

    const ctrl = new AbortController();
    const sse = await fetch(`${base}/api/eventos`, { headers: auth, signal: ctrl.signal });
    const lector = sse.body?.getReader();
    await lector?.read(); // «: conectado»
    eventos.emit('evento', { tipo: 'nivel', funcion: 'consultar', de: 'sugerir', a: 'ejecutar_solo', motivo: 'x', quien: 'sistema' });
    const { value } = (await lector?.read()) ?? {};
    assert.match(new TextDecoder().decode(value), /"tipo":"nivel"/);
    ctrl.abort();
  } finally {
    s.close();
    s.closeAllConnections();
  }
});

test('consola: cuando el negocio declara paneles operativos, /api/operacion y /api/operacion/accion funcionan en vivo', async () => {
  const eventos = new EventEmitter();
  const acciones: { seccion: string; item: string; accion: string }[] = [];
  const s = crearConsola({
    usuario: 'operador',
    clave: 'secreta',
    gobierno: {
      estado: async () => ({ funciones: [], panico: 'normal' as const, diasMinimos: 0, contadores: { conversaciones: 0, turnos: 0 }, cambios: [] }),
      aprobarSubida: async () => ({ ok: false, motivo: 'no' }),
      resolverBandeja: async () => ({ ok: true, motivo: 'sí' }),
    },
    registro: {
      eventos,
      bandeja: async () => [],
      turnos: async () => [],
      ponerPanico: async () => {},
      marcarReversible: async () => {},
    },
    union: async () => null,
    negocio: { subtitulo: 'Negocio con paneles', redactar: null, operacion: '4 · Gestión' },
    redactar: null,
    paneles: {
      async ver() {
        return {
          pendientes: 1,
          resumen: [{ rotulo: 'Reservas pendientes', valor: 1 }],
          secciones: [
            {
              id: 'reservas',
              titulo: 'Reservas',
              pendientes: 1,
              total: 1,
              vacio: 'Sin reservas.',
              items: [{ id: '42', titulo: 'Reserva #42', campos: [{ rotulo: 'Cliente', valor: 'Daniel' }] }],
            },
          ],
        };
      },
      async accion(seccion, item, accion) {
        acciones.push({ seccion, item, accion });
        return accion === 'confirmar' ? { ok: true, motivo: 'Reserva confirmada.' } : { ok: false, motivo: 'Acción inválida.' };
      },
    },
    registrar: () => {},
  });
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const auth = { authorization: `Basic ${Buffer.from('operador:secreta').toString('base64')}`, 'content-type': 'application/json' };
  try {
    const vista = (await (await fetch(`${base}/api/operacion`, { headers: auth })).json()) as { pendientes: number; secciones: { id: string }[] };
    assert.equal(vista.pendientes, 1);
    assert.equal(vista.secciones[0]?.id, 'reservas');

    assert.equal((await fetch(`${base}/api/operacion/accion`, { method: 'POST', headers: auth, body: '{"seccion":"reservas"}' })).status, 400);
    const ok = await fetch(`${base}/api/operacion/accion`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ seccion: 'reservas', item: '42', accion: 'confirmar' }),
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(acciones, [{ seccion: 'reservas', item: '42', accion: 'confirmar' }]);
    const err = await fetch(`${base}/api/operacion/accion`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ seccion: 'reservas', item: '42', accion: 'otra' }),
    });
    assert.equal(err.status, 409);
  } finally {
    s.close();
    s.closeAllConnections();
  }
});

test('difusión: los borradores nuevos van a la bandeja (uno pendiente por clave) y la aprobada sale con su clave de envío', async () => {
  const bandeja: { funcion: string; borrador: string; datos: Record<string, unknown> }[] = [];
  const envios: (string | undefined)[] = [];
  const registradas: unknown[] = [];
  const difusion = crearDifusion({
    difusion: {
      async redactar() {
        return [
          { funcion: 'anunciar', clave: 'yerba', envio: 'yerba:1', texto: 'Oferta de yerba', destinatarios: 2, datos: { producto: 'yerba' } },
          { funcion: 'anunciar', clave: 'cafe', envio: 'cafe:1', texto: 'Oferta de café', destinatarios: 1, datos: { producto: 'cafe' } },
        ];
      },
      async destinatarios() {
        return [
          { id: 1, telefono: '000000000001' },
          { id: 2, telefono: '000000000002' },
        ];
      },
      async registrar(funcion, _datos, texto, r) {
        registradas.push({ funcion, texto, ...r });
      },
    },
    registro: {
      async alBandeja(i) {
        bandeja.push({ funcion: i.funcion, borrador: i.borrador, datos: i.datos ?? {} });
        return bandeja.length;
      },
      async hayPendienteDeDifusion(clave) {
        return clave === 'cafe';
      },
    },
    pulsechat: {
      async enviar(_linea, _destino, _mensaje, clave) {
        envios.push(clave);
        return { deliveryId: 'dlv' };
      },
      async codigoDeUnion() {
        return { codigo: 'x', numero: null };
      },
    } satisfies ClientePulseChat,
    linea: 'sandbox',
    registrar: () => {},
  });
  assert.equal(await difusion.redactar(), 1, 'el del café ya tenía uno pendiente');
  assert.deepEqual(bandeja, [{ funcion: 'anunciar', borrador: 'Oferta de yerba', datos: { producto: 'yerba', clave: 'yerba', envio: 'yerba:1', destinatarios: 2 } }]);
  assert.deepEqual(await difusion.difundir('anunciar', bandeja[0]?.datos ?? {}, 'Oferta de yerba'), { destinatarios: 2, enviados: 2 });
  assert.deepEqual(envios, ['difusion:yerba:1:1', 'difusion:yerba:1:2'], 'una clave de idempotencia por destinatario y por contenido');
  assert.deepEqual(registradas, [{ funcion: 'anunciar', texto: 'Oferta de yerba', destinatarios: 2, enviados: 2 }]);
});
