/** El contrato de este negocio (los focos de calor de INPE): lo que el arranque le pasa al agente. Sin red ni base. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTRATO, INSTRUCCION } from './index.js';

test('contrato: las instrucciones piden «detecciones», la fuente con la hora de la carga y nunca «focos» a secas', () => {
  assert.match(INSTRUCCION, /decí «N detecciones de focos de calor»/);
  assert.match(INSTRUCCION, /nunca «focos» a secas: en Bolivia un «foco» es una bombilla/);
  assert.match(INSTRUCCION, /con la fecha y hora de la carga/);
  assert.equal(CONTRATO.instruccion, INSTRUCCION);
});

test('contrato: una sola lectura juzgada; las escrituras traen sus argumentos y la difusión no se le ofrece al modelo', () => {
  assert.deepEqual(CONTRATO.funciones.filter((f) => f.juzgada).map((f) => f.nombre), ['consultar_focos']);
  for (const f of CONTRATO.funciones.filter((x) => x.clase === 'escritura_reversible')) assert.ok(f.parametros, f.nombre);
  const difundir = CONTRATO.funciones.find((f) => f.nombre === 'difundir_alerta');
  assert.equal(difundir?.soloOperador, true);
  assert.equal(difundir?.parametros, undefined, 'sin parámetros: el modelo nunca la ve');
});

test('contrato: el verificador de salida reconoce cuando el modelo dice que suscribió o dio de baja', () => {
  for (const t of ['Listo, ya te suscribí a Chiquitos.', 'Te di de baja.', 'Quedaste suscripta.', 'Ya está hecho.']) assert.match(t, CONTRATO.afirmaHecho, t);
  for (const t of ['¿Querés suscribirte a Chiquitos?', 'En Chiquitos hubo 3 detecciones de focos de calor.']) {
    assert.doesNotMatch(t, CONTRATO.afirmaHecho, t);
  }
});
