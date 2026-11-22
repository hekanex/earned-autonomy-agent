import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FuncionDelNegocio } from './contrato.js';
import { decidirHerramientas, type Turno } from './permisos.js';

// Un catálogo de juguete con la misma forma que el de la demo: una lectura, dos escrituras reversibles y una pública
// que solo dispara el operador.
const CATALOGO: readonly FuncionDelNegocio[] = [
  { nombre: 'consultar', descripcion: '', clase: 'lectura', nivelInicial: 'sugerir' },
  { nombre: 'reservar', descripcion: '', clase: 'escritura_reversible', nivelInicial: 'confirmar' },
  { nombre: 'cancelar', descripcion: '', clase: 'escritura_reversible', nivelInicial: 'confirmar' },
  { nombre: 'anunciar', descripcion: '', clase: 'escritura_publica', nivelInicial: 'sugerir', soloOperador: true },
];

const normal: Turno = { pausa: false, quien: 'contacto', identidadConocida: true, sospechaInyeccion: false, canalConBotones: true };

test('un contacto normal ve la lectura y las escrituras reversibles; la pública es solo del operador', () => {
  const d = decidirHerramientas(CATALOGO, {}, normal);
  assert.deepEqual(d.permitidas, ['consultar', 'reservar', 'cancelar']);
  assert.deepEqual(d.quitadas, [{ nombre: 'anunciar', motivo: 'autonomia' }]);
});

test('el operador sí puede disparar la pública', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, quien: 'operador' });
  assert.ok(d.permitidas.includes('anunciar'));
});

test('pausa: ninguna herramienta, con el motivo', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, pausa: true });
  assert.deepEqual(d.permitidas, []);
  assert.ok(d.quitadas.every((q) => q.motivo === 'pausa'));
});

test('sospecha de inyección: solo lecturas', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, sospechaInyeccion: true });
  assert.deepEqual(d.permitidas, ['consultar']);
  assert.deepEqual(d.quitadas.filter((q) => q.motivo === 'inyeccion').map((q) => q.nombre), ['reservar', 'cancelar']);
});

test('sin identidad no hay escrituras', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, identidadConocida: false });
  assert.deepEqual(d.permitidas, ['consultar']);
});

test('«confirmar» necesita botones; si la función ganó «ejecutar solo», ya no', () => {
  const sinBotones = { ...normal, canalConBotones: false };
  assert.deepEqual(decidirHerramientas(CATALOGO, {}, sinBotones).permitidas, ['consultar']);
  const ganada = decidirHerramientas(CATALOGO, { reservar: 'ejecutar_solo' }, sinBotones);
  assert.deepEqual(ganada.permitidas, ['consultar', 'reservar']);
});
