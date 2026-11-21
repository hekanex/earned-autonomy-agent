/** La lectura del CSV de INPE, con filas en su formato real (columnas, espacios, -999 y campos vacíos). Sin red. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { archivoDelDia, bajarDia, focosDeBolivia, ultimosDias, URL_INPE } from './inpe.js';

const ENCABEZADO =
  'id,lat,lon,data_hora_gmt,satelite,municipio,estado,pais,municipio_id,estado_id,pais_id,numero_dias_sem_chuva,precipitacao,risco_fogo,bioma,frp';
const CSV = [
  ENCABEZADO,
  'a1, -16.500000, -60.900000,2026-11-19 14:10:00,GOES-19,Chiquitos,Santa Cruz,Bolivia,1,1,28,12,0.0,0.91,,40.5',
  'a2, -16.600000, -61.000000,2026-11-19 15:00:00,NOAA-20,José Miguel de Velasco,Santa Cruz,Bolivia,1,1,28,-999,0.0,-999,,',
  'b1,  -3.496400, -54.095500,2026-11-19 00:00:00,GOES-19,URUARÁ,PARÁ,Brasil,1508159,15,33,13,0.3,1.0,Amazônia,60.8',
  'a3, rota, -61.000000,2026-11-19 15:00:00,NOAA-20,Sara,Santa Cruz,Bolivia,1,1,28,1,0,0.2,,1',
  '"a4", -14.800000, -64.900000,2026-11-19 16:00:00,AQUA_M-T,"Cercado, Beni",El Beni,Bolivia,1,1,28,3,0.1,0.5,,12',
].join('\r\n');

test('INPE: solo Bolivia; provincia de `municipio` y departamento de `estado`; -999 y vacío son «sin dato»', () => {
  const focos = focosDeBolivia(CSV);
  assert.deepEqual(
    focos.map((f) => f.id),
    ['a1', 'a2', 'a4'],
    'Brasil no entra y una fila rota no frena la carga',
  );
  assert.deepEqual(focos[0], {
    id: 'a1',
    detectadoEn: '2026-11-19T14:10:00Z',
    lat: -16.5,
    lon: -60.9,
    satelite: 'GOES-19',
    departamento: 'Santa Cruz',
    provincia: 'Chiquitos',
    diasSinLluvia: 12,
    precipitacion: 0,
    riesgoFuego: 0.91,
    frp: 40.5,
  });
  assert.equal(focos[1]?.diasSinLluvia, null);
  assert.equal(focos[1]?.riesgoFuego, null);
  assert.equal(focos[1]?.frp, null);
  assert.equal(focos[2]?.provincia, 'Cercado, Beni', 'un campo entre comillas puede traer una coma');
});

test('INPE: si cambia el formato, falla en vez de cargar columnas corridas', () => {
  assert.throws(() => focosDeBolivia('id,lat,lon\n1,2,3'), /falta la columna «data_hora_gmt»/);
  assert.deepEqual(focosDeBolivia(''), []);
});

test('INPE: nombre del archivo, días UTC y descarga (404 = todavía no publicado)', async () => {
  assert.equal(archivoDelDia('2026-11-19'), 'focos_diario_20261119.csv');
  assert.throws(() => archivoDelDia('19/11/2026'));
  assert.deepEqual(ultimosDias(3, new Date('2026-11-20T02:00:00Z')), ['2026-11-20', '2026-11-19', '2026-11-18']);
  const pedidas: string[] = [];
  const falso =
    (status: number, cuerpo = ''): typeof fetch =>
    async (url) => {
      pedidas.push(String(url));
      return new Response(cuerpo, { status });
    };
  assert.equal(await bajarDia('2026-11-19', falso(200, CSV)), CSV);
  assert.equal(pedidas[0], `${URL_INPE}focos_diario_20261119.csv`);
  assert.equal(await bajarDia('2026-11-21', falso(404)), null);
  await assert.rejects(bajarDia('2026-11-19', falso(500)), /INPE respondió 500/);
});
