/**
 * La escalera de punta a punta, como en la charla: sugerir con el juez, la subida con 50 casos, ejecutar solo con
 * auditoría, la bajada por correcciones, confirmar con botones, la bandeja, la difusión y el interruptor de pánico.
 * Postgres real (esquema propio) y un modelo de ensayo sin red.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APAGADO } from '../agente/gobierno.js';
import { armarEntorno, HAY_BASE, mentir, type Entorno } from './entorno.js';

const PREGUNTA = '¿Cuántos focos hay en Chiquitos?';

async function conEntorno(f: (e: Entorno) => Promise<void>, opciones?: { diasMinimos?: number }): Promise<void> {
  const e = await armarEntorno(opciones);
  try {
    await f(e);
  } finally {
    await e.cerrar();
  }
}

const textoDe = (s: { mensaje: { text: string } }): string => s.mensaje.text;

test('sugerir: el borrador que coincide con la base sale «✓ verificado» y suma un acuerdo', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    const s = await e.escribir(PREGUNTA);
    assert.match(textoDe(s), /hubo 3 detecciones/);
    assert.match(textoDe(s), /✓ verificado$/);
    const ev = await e.registro.evidencia('consultar_focos');
    assert.deepEqual([ev.casos, ev.acuerdos], [1, 1]);
  }),
);

test('sugerir: si el agente se equivoca, sale la respuesta de la base y cuenta como corrección', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    e.modelo.ajuste = mentir;
    const s = await e.escribir(PREGUNTA);
    assert.doesNotMatch(textoDe(s), /hubo 10/, 'la cifra equivocada no sale');
    assert.match(textoDe(s), /En la provincia Chiquitos \(Santa Cruz\) hubo 3 detecciones/);
    assert.match(textoDe(s), /✓ verificado con la base$/);
    const ev = await e.registro.evidencia('consultar_focos');
    assert.deepEqual([ev.casos, ev.acuerdos], [1, 0]);
  }),
);

test('la subida: con 50 casos reales y piso ≥ 0,85, consultar_focos pasa sola a ejecutar solo; la bajada: 3 correcciones la devuelven', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    for (let i = 0; i < 49; i++) await e.escribir(PREGUNTA);
    assert.equal(await e.nivel('consultar_focos'), 'sugerir', 'con 49 casos todavía no');
    await e.escribir(PREGUNTA);
    assert.equal(await e.nivel('consultar_focos'), 'ejecutar_solo');
    const [subida] = await e.registro.cambiosDeNivel(1);
    assert.equal(subida?.quien, 'sistema');
    assert.match(subida?.motivo ?? '', /sube sola: piso \d+ % con 50 casos/);

    // En ejecutar solo la respuesta sale al instante, sin esperar al juez; el juez audita después.
    const s = await e.escribir(PREGUNTA);
    assert.doesNotMatch(textoDe(s), /verificado/);
    assert.ok(s.despues, 'la auditoría queda para después del envío');
    await s.despues?.();
    const [auditado] = await e.registro.turnos(1);
    assert.equal((auditado?.traza.veredicto as { acuerdo?: boolean } | undefined)?.acuerdo, true, 'la traza guarda el veredicto de la auditoría');

    // El ataque: tres respuestas equivocadas. La auditoría las marca y la función baja sola.
    e.modelo.ajuste = mentir;
    for (let i = 0; i < 3; i++) {
      const x = await e.escribir(PREGUNTA);
      assert.match(textoDe(x), /hubo 10/, 'en ejecutar solo el error sí sale: por eso existe la bajada');
      await x.despues?.();
    }
    assert.equal(await e.nivel('consultar_focos'), 'sugerir');
    const [bajada] = await e.registro.cambiosDeNivel(1);
    assert.match(bajada?.motivo ?? '', /baja sola: 6 % de correcciones en los últimos 50 casos/);

    // Recién bajada no vuelve a subir en el caso siguiente: para subir cuentan solo los casos nuevos.
    e.modelo.ajuste = null;
    await e.escribir(PREGUNTA);
    assert.equal(await e.nivel('consultar_focos'), 'sugerir');
  }),
);

test('con 60 mensajes a la vez, la subida se aplica una sola vez', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    await Promise.all(Array.from({ length: 60 }, (_, i) => e.escribir(PREGUNTA, 1000 + i)));
    assert.equal(await e.nivel('consultar_focos'), 'ejecutar_solo');
    const { rows } = await e.base.query<{ n: number }>('SELECT count(*)::int AS n FROM cambios_nivel');
    assert.equal(rows[0]?.n, 1);
  }),
);

test('el reloj real: con 14 días mínimos, 50 casos del mismo día no alcanzan', { skip: HAY_BASE }, () =>
  conEntorno(
    async (e) => {
      for (let i = 0; i < 50; i++) await e.escribir(PREGUNTA);
      assert.equal(await e.nivel('consultar_focos'), 'sugerir');
      const est = await e.gobierno.evaluarFuncion('consultar_focos', false);
      assert.ok(est.falta.some((f) => /0 de 14 días/.test(f)));
    },
    { diasMinimos: 14 },
  ),
);

test('confirmar: se congela el plan y salen los botones; «Sí» ejecuta ese plan con recibo y suma un acuerdo', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    const s = await e.escribir('Avisame de Chiquitos');
    assert.equal(s.mensaje.type, 'buttons');
    const botones = s.mensaje.type === 'buttons' ? s.mensaje.buttons : [];
    assert.deepEqual(botones.map((b) => b.text), ['Sí', 'No']);
    const si = botones[0]?.id ?? '';
    assert.match(si, /^plan:[0-9a-f-]{36}:si$/);
    assert.equal(await e.contactos.estaSuscripto(e.ana.id, { departamento: 'Santa Cruz', provincia: 'Chiquitos' }), false, 'nada antes del Sí');

    const r = await e.tocar(si);
    assert.match(r ? textoDe(r) : '', /^Listo: suscripto a la provincia Chiquitos \(Santa Cruz\)\. Recibo R-[0-9A-F]{6}\.$/);
    assert.equal(await e.contactos.estaSuscripto(e.ana.id, { departamento: 'Santa Cruz', provincia: 'Chiquitos' }), true);
    const ev = await e.registro.evidencia('suscribir_alertas');
    assert.deepEqual([ev.casos, ev.acuerdos], [1, 1]);

    const otraVez = await e.tocar(si);
    assert.equal(otraVez ? textoDe(otraVez) : '', 'Ese pedido ya se resolvió.', 'dos toques no ejecutan dos veces');
  }),
);

test('confirmar: «No» no hace nada y cuenta como corrección', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    const s = await e.escribir('Avisame de Chiquitos');
    const no = s.mensaje.type === 'buttons' ? (s.mensaje.buttons[1]?.id ?? '') : '';
    const r = await e.tocar(no);
    assert.equal(r ? textoDe(r) : '', 'Entendido: no hice ningún cambio.');
    assert.equal(await e.contactos.estaSuscripto(e.ana.id, { departamento: 'Santa Cruz', provincia: 'Chiquitos' }), false);
    const ev = await e.registro.evidencia('suscribir_alertas');
    assert.deepEqual([ev.casos, ev.acuerdos], [1, 0]);
  }),
);

test('pánico «sugerir»: las escrituras van a la bandeja; el operador aprueba, se ejecuta y se le avisa al contacto', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    await e.registro.ponerPanico('sugerir');
    const s = await e.escribir('Avisame de Chiquitos');
    assert.equal(s.mensaje.type, 'text', 'sin botones: en sugerir no se confirma, se revisa');
    assert.match(textoDe(s), /persona lo va a revisar/);
    const [item] = await e.registro.bandeja();
    assert.equal(item?.funcion, 'suscribir_alertas');
    const r = await e.gobierno.resolverBandeja(item?.id ?? 0, 'aprobar');
    assert.deepEqual(r, { ok: true, motivo: 'aprobada' });
    assert.equal(await e.contactos.estaSuscripto(e.ana.id, { departamento: 'Santa Cruz', provincia: 'Chiquitos' }), true);
    assert.match(e.avisos[0]?.texto ?? '', /^Listo: suscripto a la provincia Chiquitos/);
    assert.equal((await e.gobierno.resolverBandeja(item?.id ?? 0, 'aprobar')).ok, false, 'dos clics no ejecutan dos veces');
  }),
);

test('pánico «apagado»: contesta el mensaje fijo sin llamar al modelo (funciona con Gemini caído)', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    await e.registro.ponerPanico('apagado');
    const antes = e.modelo.pedidos.length;
    const s = await e.escribir(PREGUNTA);
    assert.equal(textoDe(s), APAGADO);
    assert.equal(e.modelo.pedidos.length, antes);
  }),
);

test('la difusión: el operador aprueba la alerta tal cual (acuerdo) o la edita (corrección)', { skip: HAY_BASE }, async () =>
  conEntorno(async (e) => {
    const id = await e.registro.alBandeja({ tipo: 'difusion', funcion: 'difundir_alerta', borrador: 'Alerta A', datos: { clave: 'x' } });
    assert.deepEqual(await e.gobierno.resolverBandeja(id, 'aprobar'), { ok: true, motivo: 'aprobada (1 de 1 enviados)' });
    const id2 = await e.registro.alBandeja({ tipo: 'difusion', funcion: 'difundir_alerta', borrador: 'Alerta B', datos: { clave: 'y' } });
    assert.deepEqual(await e.gobierno.resolverBandeja(id2, 'aprobar', 'Alerta B corregida'), { ok: true, motivo: 'editada (1 de 1 enviados)' });
    assert.deepEqual(e.difusiones.map((d) => d.texto), ['Alerta A', 'Alerta B corregida']);
    const ev = await e.registro.evidencia('difundir_alerta');
    assert.deepEqual([ev.casos, ev.acuerdos], [2, 1]);
  }),
);

test('la consola: el estado trae cada función con su nivel, su evidencia y lo que le falta', { skip: HAY_BASE }, () =>
  conEntorno(async (e) => {
    await e.escribir(PREGUNTA);
    const est = await e.gobierno.estado();
    const c = est.funciones.find((f) => f.funcion === 'consultar_focos');
    assert.equal(c?.nivel, 'sugerir');
    assert.equal(c?.casos, 1);
    assert.deepEqual(c?.siguiente, { nivel: 'ejecutar_solo', piso: 0.85, casos: 50, aprobacion: 'sola' });
    assert.ok(c?.falta.some((f) => f === 'faltan 49 casos (1 de 50)'));
    assert.equal(est.funciones.find((f) => f.funcion === 'difundir_alerta')?.soloOperador, true);
    assert.deepEqual(est.contadores, { conversaciones: 1, turnos: 1 });
  }),
);
