/**
 * La consulta directa (implementación de `consultar_focos` y oráculo). La resolución de lugares corre sin base; la carga y
 * las consultas, contra Postgres en un esquema propio que se borra al terminar:
 *   docker compose up -d   y   DATABASE_URL=postgres://agente:agente-local@localhost:5432/agente npm test
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { cargarDia, consultarFocos, fechasCargadas, hoyEnBolivia, normalizar, resolverLugar } from './focos.js';

const SC = 'Santa Cruz';
const CONOCIDOS = [
  { departamento: SC, provincia: 'Chiquitos' },
  { departamento: SC, provincia: 'José Miguel de Velasco' },
  { departamento: SC, provincia: 'Ñuflo de Chávez' },
  { departamento: 'El Beni', provincia: 'Cercado' },
  { departamento: 'El Beni', provincia: 'Moxos' },
  { departamento: 'Tarija', provincia: 'Cercado' },
];

test('hoy en Bolivia: a las 21:00 del 27 sigue siendo el 27, aunque en UTC ya sea el 28', () => {
  assert.equal(hoyEnBolivia(new Date('2026-11-28T01:00:00Z')), '2026-11-27');
  assert.equal(hoyEnBolivia(new Date('2026-11-28T04:00:00Z')), '2026-11-28');
});

test('lugares: sin tildes ni mayúsculas, una parte del nombre alcanza, «Beni» es «El Beni»', () => {
  assert.equal(normalizar('  Ñuflo de CHÁVEZ '), 'nuflo de chavez');
  assert.equal(normalizar('Provincia de Chiquitos'), 'chiquitos');
  assert.equal(normalizar('El Beni'), 'beni');
  assert.deepEqual(resolverLugar(CONOCIDOS, { provincia: 'nuflo de chavez' }), {
    estado: 'ok',
    lugar: { departamento: SC, provincia: 'Ñuflo de Chávez' },
  });
  assert.deepEqual(resolverLugar(CONOCIDOS, { provincia: 'Velasco' }), {
    estado: 'ok',
    lugar: { departamento: SC, provincia: 'José Miguel de Velasco' },
  });
  assert.deepEqual(resolverLugar(CONOCIDOS, { departamento: 'Beni' }), { estado: 'ok', lugar: { departamento: 'El Beni' } });
  assert.deepEqual(resolverLugar(CONOCIDOS, {}), { estado: 'ok', lugar: null }, 'sin lugar: toda Bolivia');
});

test('lugares: un nombre en dos departamentos es ambiguo, salvo que digan cuál', () => {
  const r = resolverLugar(CONOCIDOS, { provincia: 'Cercado' });
  assert.equal(r.estado, 'ambiguo');
  assert.deepEqual(r.estado === 'ambiguo' ? r.opciones.map((o) => o.departamento).sort() : [], ['El Beni', 'Tarija']);
  assert.deepEqual(resolverLugar(CONOCIDOS, { provincia: 'Cercado', departamento: 'Tarija' }), {
    estado: 'ok',
    lugar: { departamento: 'Tarija', provincia: 'Cercado' },
  });
});

test('lugares: un municipio conocido se responde por su provincia, y «San Ignacio» a secas es ambiguo', () => {
  const velasco = resolverLugar(CONOCIDOS, { provincia: 'San Ignacio de Velasco' });
  assert.equal(velasco.estado, 'ok');
  assert.deepEqual(velasco.estado === 'ok' && velasco.lugar, { departamento: SC, provincia: 'José Miguel de Velasco' });
  assert.match(velasco.estado === 'ok' ? (velasco.aclaracion ?? '') : '', /es un municipio: el dato es de su provincia, José Miguel de Velasco/);
  const sanIgnacio = resolverLugar(CONOCIDOS, { provincia: 'San Ignacio' });
  assert.equal(sanIgnacio.estado, 'ambiguo');
  assert.deepEqual(sanIgnacio.estado === 'ambiguo' ? sanIgnacio.opciones.map((o) => o.provincia) : [], ['José Miguel de Velasco', 'Moxos']);
  const enBeni = resolverLugar(CONOCIDOS, { provincia: 'San Ignacio', departamento: 'Beni' });
  assert.deepEqual(enBeni.estado === 'ok' && enBeni.lugar, { departamento: 'El Beni', provincia: 'Moxos' });
});

test('lugares: lo que no está en la base vuelve con sugerencias', () => {
  const r = resolverLugar(CONOCIDOS, { provincia: 'Chiquito' });
  assert.equal(r.estado, 'no_encontrado');
  assert.deepEqual(r.estado === 'no_encontrado' ? r.sugerencias : [], [{ departamento: SC, provincia: 'Chiquitos' }]);
  assert.equal(resolverLugar(CONOCIDOS, { departamento: 'Atlántida' }).estado, 'no_encontrado');
});

const ENCABEZADO =
  'id,lat,lon,data_hora_gmt,satelite,municipio,estado,pais,municipio_id,estado_id,pais_id,numero_dias_sem_chuva,precipitacao,risco_fogo,bioma,frp';
const fila = (id: string, provincia: string, departamento: string, dias: number, riesgo: number, frp: number): string =>
  `${id}, -16.5, -60.9,2026-11-19 14:10:00,GOES-19,${provincia},${departamento},Bolivia,1,1,28,${dias},0.0,${riesgo},,${frp}`;

const URL_BASE = process.env.DATABASE_URL;

test(
  'base: carga, versión nueva del día, días faltantes y consulta directa',
  { skip: URL_BASE ? false : 'sin DATABASE_URL: docker compose up -d' },
  async () => {
    const esquema = `prueba_${process.pid}_${Date.now()}`;
    const base = conectar(URL_BASE ?? '', { esquema });
    try {
      await base.query(`CREATE SCHEMA ${esquema}`);
      await aplicarEsquemas(base, ESQUEMAS);
      const v1 = [
        ENCABEZADO,
        fila('a1', 'Chiquitos', SC, 12, 0.91, 40.5),
        fila('a2', 'José Miguel de Velasco', SC, 3, 0.4, 10),
        fila('a3', 'Chiquitos', SC, 5, 0.2, 7.25),
        fila('a4', 'Cercado', 'El Beni', 1, 0.1, 3),
        fila('a6', 'Cercado', 'Tarija', 1, 0.1, 3),
      ].join('\n');
      assert.deepEqual(await cargarDia(base, '2026-11-19', async () => v1), { fecha: '2026-11-19', estado: 'cargada', filas: 5 });
      assert.equal((await cargarDia(base, '2026-11-19', async () => v1)).estado, 'sin_cambios', 'el mismo archivo no se recarga');
      assert.deepEqual(await cargarDia(base, '2026-11-20', async () => null), { fecha: '2026-11-20', estado: 'sin_archivo', filas: 0 });

      const chiquitos = await consultarFocos(base, { provincia: 'chiquitos' });
      assert.equal(chiquitos.estado, 'ok');
      if (chiquitos.estado !== 'ok') return;
      assert.deepEqual(
        { ...chiquitos, fuente: '' },
        {
          estado: 'ok',
          fecha: '2026-11-19',
          lugar: { departamento: SC, provincia: 'Chiquitos' },
          detecciones: 2,
          riesgoFuegoMaximo: 0.91,
          diasSinLluviaMaximo: 12,
          frpMaximo: 40.5,
          masAfectadas: [],
          fuente: '',
        },
      );
      assert.match(chiquitos.fuente, /^INPE — Programa Queimadas, carga del \d\d\/\d\d \d\d:\d\d \(hora de Bolivia\)$/);

      const sc = await consultarFocos(base, { departamento: 'santa cruz', fecha: '2026-11-19' });
      assert.deepEqual(sc.estado === 'ok' && [sc.detecciones, sc.masAfectadas], [
        3,
        [
          { lugar: { departamento: SC, provincia: 'Chiquitos' }, detecciones: 2 },
          { lugar: { departamento: SC, provincia: 'José Miguel de Velasco' }, detecciones: 1 },
        ],
      ]);
      const bolivia = await consultarFocos(base, {});
      assert.equal(bolivia.estado === 'ok' && bolivia.detecciones, 5);
      assert.equal((await consultarFocos(base, { provincia: 'Cercado' })).estado, 'ambiguo');
      const sanIgnacio = await consultarFocos(base, { provincia: 'San Ignacio de Velasco' });
      assert.equal(sanIgnacio.estado === 'ok' && sanIgnacio.detecciones, 1);
      assert.deepEqual(await consultarFocos(base, { fecha: '2026-11-18' }), {
        estado: 'sin_datos',
        fecha: '2026-11-18',
        fechasDisponibles: ['2026-11-19'],
      });

      // El archivo del día crece: la versión nueva agrega lo nuevo sin duplicar lo que ya estaba.
      const v2 = `${v1}\n${fila('a5', 'Chiquitos', SC, 13, 0.95, 50)}`;
      assert.equal((await cargarDia(base, '2026-11-19', async () => v2)).filas, 6);
      const despues = await consultarFocos(base, { provincia: 'Chiquitos' });
      assert.deepEqual(despues.estado === 'ok' && [despues.detecciones, despues.riesgoFuegoMaximo], [3, 0.95]);
      const { rows } = await base.query<{ n: number }>('SELECT count(*)::int AS n FROM focos');
      assert.equal(rows[0]?.n, 6);

      // A las 20:00 de Bolivia ya existe el archivo del día UTC siguiente, casi vacío: no cuenta como «el último día»
      // hasta que en Bolivia también sea ese día.
      assert.equal((await cargarDia(base, '2026-11-20', async () => ENCABEZADO)).estado, 'cargada');
      assert.deepEqual(await fechasCargadas(base, '2026-11-19'), ['2026-11-19']);
      assert.deepEqual(await fechasCargadas(base, '2026-11-20'), ['2026-11-20', '2026-11-19']);
    } finally {
      await base.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`).catch(() => {});
      await base.end();
    }
  },
);
