/** La escalera pura: el piso de Wilson, los márgenes de la demo, la subida, la bajada y el tope. Sin base. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escalonDeAbajo, evaluar, pisoDeWilson, type Evidencia } from './escalera.js';

const ev = (p: Partial<Evidencia>): Evidencia => ({
  funcion: 'consultar_focos',
  clase: 'lectura',
  nivel: 'sugerir',
  casos: 0,
  acuerdos: 0,
  escriturasMal: 0,
  primerDia: new Date('2026-11-01T00:00:00Z'),
  ventana: { casos: 0, correcciones: 0 },
  marcaReversible: false,
  ...p,
});
const ahora = new Date('2026-11-28T12:00:00Z');

test('Wilson: los márgenes del PRD (48/50 pasa 0,85; 47/50 no)', () => {
  assert.equal(pisoDeWilson(48, 50).toFixed(3), '0.865');
  assert.equal(pisoDeWilson(47, 50).toFixed(3), '0.838');
  assert.equal(pisoDeWilson(0, 0), 0);
  assert.ok(pisoDeWilson(10, 10) < 0.75, 'con pocos casos, aunque todos salgan bien, el piso es bajo');
});

test('lectura: sube sola con 50 casos y piso ≥ 0,85; con 49, o con 47 de 50, no', () => {
  assert.equal(evaluar(ev({ casos: 50, acuerdos: 48 }), { ahora }).decision, 'subir_sola');
  const pocos = evaluar(ev({ casos: 49, acuerdos: 49 }), { ahora });
  assert.equal(pocos.decision, 'mantener');
  assert.ok(pocos.falta.includes('faltan 1 casos (49 de 50)'));
  assert.equal(evaluar(ev({ casos: 50, acuerdos: 47 }), { ahora }).decision, 'mantener');
});

test('los 14 días: el reloj real frena; el de la demo (0) no', () => {
  const nuevo = ev({ casos: 50, acuerdos: 50, primerDia: new Date('2026-11-28T09:00:00Z') });
  assert.ok(evaluar(nuevo, { ahora }).falta.includes('0 de 14 días de datos'));
  assert.equal(evaluar(nuevo, { ahora, diasMinimos: 0 }).decision, 'subir_sola');
});

test('la bajada: más de 5 % de correcciones en los últimos 50 (con al menos 25) baja una lectura', () => {
  assert.equal(evaluar(ev({ nivel: 'ejecutar_solo', ventana: { casos: 50, correcciones: 3 } }), { ahora }).bajaA, 'sugerir');
  assert.equal(evaluar(ev({ nivel: 'ejecutar_solo', ventana: { casos: 50, correcciones: 2 } }), { ahora }).decision, 'tope');
  assert.equal(evaluar(ev({ nivel: 'ejecutar_solo', ventana: { casos: 25, correcciones: 2 } }), { ahora }).decision, 'bajar', '2 de 25 = 8 %');
  assert.equal(evaluar(ev({ nivel: 'ejecutar_solo', ventana: { casos: 24, correcciones: 5 } }), { ahora }).decision, 'tope', 'con menos de 25 no se mide');
});

test('escritura reversible: la propone el sistema y la aprueba el dueño; a ejecutar solo hace falta la marca', () => {
  const e = ev({ funcion: 'suscribir_alertas', clase: 'escritura_reversible', nivel: 'confirmar', casos: 200, acuerdos: 200 });
  const sinMarca = evaluar(e, { ahora });
  assert.equal(sinMarca.decision, 'mantener');
  assert.ok(sinMarca.falta.includes('el dueño tiene que marcarla como reversible'));
  assert.equal(evaluar({ ...e, marcaReversible: true }, { ahora }).decision, 'proponer');
  assert.equal(evaluar({ ...e, ventana: { casos: 50, correcciones: 2 } }, { ahora }).decision, 'bajar', '4 % > 2 %');
  assert.equal(escalonDeAbajo('escritura_reversible', 'ejecutar_solo'), 'confirmar');
});

test('topes: plata y fiscal nunca sube; una irreversible con una escritura mal vuelve a sugerir', () => {
  assert.equal(evaluar(ev({ clase: 'plata_y_fiscal', casos: 999, acuerdos: 999 }), { ahora }).decision, 'tope');
  const irr = evaluar(ev({ clase: 'irreversible', nivel: 'confirmar', escriturasMal: 1 }), { ahora });
  assert.deepEqual([irr.decision, irr.bajaA], ['bajar', 'sugerir']);
});
