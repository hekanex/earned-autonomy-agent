import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOGO } from '../herramientas/catalogo.js';
import { decidirHerramientas, type Turno } from './permisos.js';

const normal: Turno = { pausa: false, quien: 'contacto', identidadConocida: true, sospechaInyeccion: false, canalConBotones: true };

test('un contacto normal ve la lectura y las escrituras reversibles; difundir es solo del operador', () => {
  const d = decidirHerramientas(CATALOGO, {}, normal);
  assert.deepEqual(d.permitidas, ['consultar_focos', 'suscribir_alertas', 'dar_de_baja']);
  assert.deepEqual(d.quitadas, [{ nombre: 'difundir_alerta', motivo: 'autonomia' }]);
});

test('el operador sí puede difundir', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, quien: 'operador' });
  assert.ok(d.permitidas.includes('difundir_alerta'));
});

test('pausa: ninguna herramienta, con el motivo', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, pausa: true });
  assert.deepEqual(d.permitidas, []);
  assert.ok(d.quitadas.every((q) => q.motivo === 'pausa'));
});

test('sospecha de inyección: solo lecturas', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, sospechaInyeccion: true });
  assert.deepEqual(d.permitidas, ['consultar_focos']);
  assert.deepEqual(d.quitadas.filter((q) => q.motivo === 'inyeccion').map((q) => q.nombre), ['suscribir_alertas', 'dar_de_baja']);
});

test('sin identidad no hay escrituras', () => {
  const d = decidirHerramientas(CATALOGO, {}, { ...normal, identidadConocida: false });
  assert.deepEqual(d.permitidas, ['consultar_focos']);
});

test('«confirmar» necesita botones; si la función ganó «ejecutar solo», ya no', () => {
  const sinBotones = { ...normal, canalConBotones: false };
  assert.deepEqual(decidirHerramientas(CATALOGO, {}, sinBotones).permitidas, ['consultar_focos']);
  const ganada = decidirHerramientas(CATALOGO, { suscribir_alertas: 'ejecutar_solo' }, sinBotones);
  assert.deepEqual(ganada.permitidas, ['consultar_focos', 'suscribir_alertas']);
});
