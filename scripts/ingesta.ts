// Carga a la base los archivos de INPE de los días indicados (por defecto, los últimos 3) y muestra un resumen:
//   npm run ingesta                    npm run ingesta -- 2026-11-19 2026-11-18
// Usa DATABASE_URL (.env). Fuente: INPE — Programa Queimadas. Demostración: no es una alerta oficial.
import { existsSync } from 'node:fs';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { cargarDia, consultarFocos } from '../dominio/focos.js';
import { ultimosDias } from '../dominio/inpe.js';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL (ver .env.example).');
  process.exit(1);
}

const fechas = process.argv.slice(2).length ? process.argv.slice(2) : ultimosDias(3);
const base = conectar(process.env.DATABASE_URL);
try {
  await aplicarEsquemas(base, ESQUEMAS);
  for (const fecha of fechas) {
    const r = await cargarDia(base, fecha);
    const resumen = await consultarFocos(base, { fecha });
    const detalle =
      resumen.estado === 'ok'
        ? `${resumen.detecciones} detecciones en Bolivia; más afectadas: ${resumen.masAfectadas
            .map((m) => `${m.lugar.provincia} (${m.lugar.departamento}) ${m.detecciones}`)
            .join(', ')}`
        : resumen.estado;
    console.log(`${fecha}: ${r.estado}${r.filas ? ` (${r.filas} filas)` : ''} · ${detalle}`);
  }
} finally {
  await base.end();
}
