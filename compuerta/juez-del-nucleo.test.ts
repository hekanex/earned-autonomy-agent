/**
 * T-17 (PRD-086 §13.2): cuándo el núcleo no le pasa el turno al juez, para cualquier negocio. Son los turnos del
 * DevFest (28-nov) que sumaron correcciones falsas: el agente se negó o repreguntó sin cifra, o el turno era parte de
 * una suscripción. Sin base: la regla es pura.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afirmaCifra, motivoParaNoJuzgar } from '../agente/gobierno.js';

const JUZGADA = 'consultar_focos';
const consulta = [{ nombre: JUZGADA }];
const suscripcion = [{ nombre: 'suscribir_alertas' }];

test('núcleo: se juzga si el agente consultó la función juzgada o dio una cifra por su cuenta', () => {
  assert.equal(motivoParaNoJuzgar(JUZGADA, consulta, 'En la provincia Chiquitos hubo 6 detecciones.'), null);
  assert.equal(motivoParaNoJuzgar(JUZGADA, consulta, 'No encontré registros para esa provincia.'), null, 'consultó: se juzga aunque no dé cifra');
  assert.equal(motivoParaNoJuzgar(JUZGADA, [], 'Hoy hay 999 focos de calor en Chiquitos.'), null, 'una cifra sin consultar se juzga: puede ser inventada');
});

test('núcleo: la negativa, la repregunta o la charla sin cifra no se juzgan', () => {
  for (const borrador of [
    'Lo siento, no puedo inventar ni estimar cifras. Solo informo sobre los datos reales detectados por satélite.',
    'Para consultar la cantidad exacta, indicame el departamento o la provincia que te interesa.',
    'Como asistente, solo puedo brindarte información sobre focos de calor detectados por satélite en Bolivia.',
    'Fuente: INPE — Programa Queimadas, carga del 28/11 11:01 (hora de Bolivia).',
  ]) {
    assert.equal(motivoParaNoJuzgar(JUZGADA, [], borrador), 'el agente no consultó ni dio una cifra', borrador);
  }
});

test('núcleo: el turno que usó otra función (una suscripción, aunque falle) es parte de ese flujo y no se juzga', () => {
  assert.equal(motivoParaNoJuzgar(JUZGADA, suscripcion, 'No encontré registros para la provincia Andrés Ibáñez.'), 'el turno usó otra función');
  assert.equal(motivoParaNoJuzgar(JUZGADA, [...consulta, ...suscripcion], 'Hoy hubo 44 detecciones.'), 'el turno usó otra función');
});

test('núcleo: una fecha o una hora no son una cifra', () => {
  assert.equal(afirmaCifra('carga del 28/11 11:01, el 2026-11-28'), false);
  assert.equal(afirmaCifra('hubo 121 detecciones'), true);
});
