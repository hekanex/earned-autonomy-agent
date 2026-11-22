// Antes de la charla: deja la escalera en cero (los casos que cuentan son los de la sala). Borra evidencia, niveles,
// cambios de nivel, traza, planes, bandeja y las tablas de la demo del negocio (`TABLAS_DE_LA_DEMO`: en esta demo,
// difusiones, contactos y suscripciones). Conserva los datos de referencia del negocio (acá, los de INPE).
//   npm run reiniciar-demo -- --si
import { existsSync } from 'node:fs';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { TABLAS_DE_LA_DEMO } from '../dominio/index.js';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL.');
  process.exit(1);
}
const TABLAS = ['evidencia', 'cambios_nivel', 'niveles', 'turnos', 'planes', 'bandeja', ...TABLAS_DE_LA_DEMO, 'mensajes_procesados', 'ajustes'];
const base = conectar(process.env.DATABASE_URL);
try {
  await aplicarEsquemas(base, ESQUEMAS);
  for (const t of TABLAS) {
    const { rows } = await base.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`);
    console.log(`${t}: ${rows[0]?.n ?? 0}`);
  }
  if (!process.argv.includes('--si')) {
    console.log('No se borró nada. Para dejar la demo en cero: npm run reiniciar-demo -- --si');
  } else {
    await base.query(`TRUNCATE ${TABLAS.join(', ')} RESTART IDENTITY`);
    console.log('Listo: la escalera quedó en cero y el pánico en «normal». Los datos de referencia del negocio siguen cargados.');
  }
} finally {
  await base.end();
}
