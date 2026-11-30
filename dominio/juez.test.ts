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
  assert.deepEqual(consulta('¿cuántos focos de calor hay hoy en Bolivia?'), { fecha: HOY });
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

// T-17: las preguntas reales del DevFest (28-nov) que el juez contaba como correcciones sin serlo (PRD-086 §13.2).
test('ante la duda no juzga: ranking, lugar que no reconoce y pregunta que no es del tema', () => {
  const no = (t: string) => {
    const r = interpretar(t, HOY, CONOCIDOS);
    return 'noAplica' in r ? r.noAplica : `juzgó: ${JSON.stringify(r.consulta)}`;
  };
  assert.match(no('Cuál es la provincia con más focos de calor ?'), /ranking/);
  assert.match(no('¿Dónde hay más incendios?'), /ranking/);
  assert.match(no('¡Excelente! ¿Podrías mostrarme las zonas más críticas?'), /ranking/);
  assert.match(no('Cuantos focos de calor hay en san jose?'), /«san»/);
  assert.match(no('Indícame el foco de calor de la chiquitania.'), /«chiquitania»/);
  assert.match(no('Foco de calor en huacaraje'), /«huacaraje»/);
  assert.match(no('Si hay 20 focos de calor en chiquitos, y 20 focos de calor en sacaba, cuantos hay en total?'), /«sacaba»/);
  assert.match(no('Que lugares me recomiendas para conocer en Santa Cruz?'), /no pregunta por focos de calor/);
  // Lo que sí juzga sigue igual: la provincia, el departamento, el apellido y la repregunta corta.
  assert.deepEqual(consulta('Informame de los focos de calor en chiquitos'), { provincia: 'Chiquitos', departamento: 'Santa Cruz' });
  assert.deepEqual(consulta('¿cuántos focos de calor hay hoy en el departamento de Santa Cruz?'), { fecha: HOY, departamento: 'Santa Cruz' });
  assert.deepEqual(consulta('La de Velasco'), { provincia: 'José Miguel de Velasco', departamento: 'Santa Cruz' });
  assert.deepEqual(consulta('Y de chiquitos?'), { provincia: 'Chiquitos', departamento: 'Santa Cruz' });
});

test('«no encontré registros» es lo mismo que 0, y la pregunta sin lugar contestada por el contexto no se juzga', async () => {
  const cero = await juzgar('focos de calor en Moxos', 'No encontré registros para la provincia Moxos hoy.', HOY, deps(ok(0)));
  assert.equal(cero.aplica && cero.acuerdo, true);
  const total: ResultadoConsultaFocos = {
    estado: 'ok',
    fecha: '2026-11-19',
    lugar: null,
    detecciones: 350,
    riesgoFuegoMaximo: 0.5,
    diasSinLluviaMaximo: 3,
    frpMaximo: 10,
    masAfectadas: [],
    fuente: 'INPE — Programa Queimadas',
  };
  const contexto = await juzgar('Dame los focos de calor', 'Hoy en la provincia Chiquitos hubo 44 detecciones de focos de calor.', HOY, deps(total));
  assert.deepEqual(contexto, { aplica: false, motivo: 'la pregunta no nombra un lugar y el agente contestó por uno de la conversación' });
  const bolivia = await juzgar('Dame los focos de calor', 'En Bolivia hubo 350 detecciones; la que más tiene es Chiquitos.', HOY, deps(total));
  assert.equal(bolivia.aplica && bolivia.acuerdo, true, 'si da el total, coincide aunque nombre una provincia');
});
