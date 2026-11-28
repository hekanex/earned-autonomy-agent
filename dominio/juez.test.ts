/** El juez: cómo entiende la pregunta (lugar y día) y cómo compara el borrador. Sin base. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConsultaFocos, ResultadoConsultaFocos } from '../herramientas/consultar-focos.js';
import { interpretar, juzgar, numerosDe } from './juez.js';

const HOY = '2026-11-20';
const CONOCIDOS = [
  { departamento: 'Santa Cruz', provincia: 'Chiquitos' },
  { departamento: 'Santa Cruz', provincia: 'José Miguel de Velasco' },
  { departamento: 'Santa Cruz', provincia: 'Andrés Ibáñez' },
  { departamento: 'El Beni', provincia: 'Moxos' },
];
const consulta = (t: string) => {
  const r = interpretar(t, HOY, CONOCIDOS);
  return 'consulta' in r ? r.consulta : r;
};

test('el día: hoy, ayer, anteayer, dd/mm, «19 de noviembre» y AAAA-MM-DD; sin día, el último cargado', () => {
  assert.deepEqual(consulta('¿cuántos focos hubo ayer en Chiquitos?'), { fecha: '2026-11-19', provincia: 'Chiquitos', departamento: 'Santa Cruz' });
  assert.equal((consulta('focos hoy en Chiquitos') as ConsultaFocos).fecha, '2026-11-20');
  assert.equal((consulta('focos anteayer en Chiquitos') as ConsultaFocos).fecha, '2026-11-18');
  assert.equal((consulta('focos el 17/11 en Chiquitos') as ConsultaFocos).fecha, '2026-11-17');
  assert.equal((consulta('focos el 16 de noviembre en Chiquitos') as ConsultaFocos).fecha, '2026-11-16');
  assert.equal((consulta('focos 2026-11-15 Chiquitos') as ConsultaFocos).fecha, '2026-11-15');
  assert.equal((consulta('¿hay focos en Chiquitos?') as ConsultaFocos).fecha, undefined);
});

test('el lugar: provincia (también por su apellido), municipio, departamento o toda Bolivia', () => {
  assert.equal((consulta('¿y en Velasco?  focos') as ConsultaFocos).provincia, 'José Miguel de Velasco');
  assert.deepEqual(consulta('focos en San Ignacio de Velasco'), { provincia: 'San Ignacio de Velasco' });
  assert.deepEqual(consulta('focos en Santa Cruz de la Sierra'), { provincia: 'Santa Cruz de la Sierra' }, 'no lo confunde con el departamento');
  assert.deepEqual(consulta('¿cuántos focos hay en el Beni?'), { departamento: 'El Beni' });
  assert.deepEqual(consulta('¿dónde hay más incendios?'), {});
});

test('lo que el juez no contesta solo no cuenta como caso', () => {
  assert.deepEqual(interpretar('hola, ¿cómo estás?', HOY, CONOCIDOS), { noAplica: 'no pregunta por focos de calor' });
  assert.deepEqual(interpretar('avisame de Chiquitos', HOY, CONOCIDOS), { noAplica: 'es un pedido de suscripción o de alerta' });
  assert.deepEqual(interpretar('focos en Chiquitos y en Moxos', HOY, CONOCIDOS), { noAplica: 'nombra más de un lugar' });
});

test('los números del borrador: con o sin separador de miles, sin confundir fechas ni horas', () => {
  assert.deepEqual([...numerosDe('Hubo 4.394 detecciones el 19/11/2026. Carga del 20/11 21:58')], [4394]);
  assert.deepEqual([...numerosDe('65 detecciones; 1,250 en Beni')].sort((a, b) => a - b), [65, 1250]);
});

const ok = (n: number): ResultadoConsultaFocos => ({
  estado: 'ok',
  fecha: '2026-11-19',
  lugar: { departamento: 'Santa Cruz', provincia: 'Chiquitos' },
  detecciones: n,
  riesgoFuegoMaximo: 0.5,
  diasSinLluviaMaximo: 3,
  frpMaximo: 10,
  masAfectadas: [],
  fuente: 'INPE — Programa Queimadas, carga del 20/11 21:58 (hora de Bolivia)',
});
const deps = (r: ResultadoConsultaFocos) => ({ consultar: async () => r, conocidos: async () => CONOCIDOS });

test('juzgar: la cifra correcta es acuerdo; otra, corrección con la respuesta de la base', async () => {
  const bien = await juzgar('¿focos ayer en Chiquitos?', 'Hubo 65 detecciones en Chiquitos.', HOY, deps(ok(65)));
  assert.deepEqual(bien.aplica && [bien.acuerdo, bien.motivo], [true, 'coincide: 65 detecciones']);
  const mal = await juzgar('¿focos ayer en Chiquitos?', 'Hubo 72 detecciones.', HOY, deps(ok(65)));
  assert.equal(mal.aplica && mal.acuerdo, false);
  assert.match(mal.aplica ? mal.respuestaCorrecta : '', /^En la provincia Chiquitos \(Santa Cruz\) hubo 65 detecciones de focos de calor el 19\/11\/2026\.\nFuente: INPE/);
  const cero = await juzgar('¿focos en Chiquitos?', 'No hubo detecciones en Chiquitos.', HOY, deps(ok(0)));
  assert.equal(cero.aplica && cero.acuerdo, true);
});

test('juzgar: ante un nombre ambiguo, preguntar es acuerdo y dar una cifra es corrección', async () => {
  const amb: ResultadoConsultaFocos = {
    estado: 'ambiguo',
    buscado: 'san ignacio',
    opciones: [
      { departamento: 'Santa Cruz', provincia: 'José Miguel de Velasco' },
      { departamento: 'El Beni', provincia: 'Moxos' },
    ],
  };
  const pregunto = await juzgar('focos en San Ignacio', '¿Te referís a José Miguel de Velasco o a Moxos?', HOY, deps(amb));
  assert.equal(pregunto.aplica && pregunto.acuerdo, true);
  const contesto = await juzgar('focos en San Ignacio', 'En San Ignacio hubo 2 detecciones.', HOY, deps(amb));
  assert.equal(contesto.aplica && contesto.acuerdo, false);
});

test('una provincia con el mismo nombre en dos departamentos va sin departamento (la base la da por ambigua)', () => {
  const conCercado = [...CONOCIDOS, { departamento: 'El Beni', provincia: 'Cercado' }, { departamento: 'Cochabamba', provincia: 'Cercado' }];
  assert.deepEqual(interpretar('¿Y en Cercado?', HOY, conCercado), { consulta: { provincia: 'Cercado' } });
  assert.deepEqual(interpretar('focos de calor en Cercado de Cochabamba', HOY, conCercado), {
    consulta: { provincia: 'Cercado', departamento: 'Cochabamba' },
  });
});
