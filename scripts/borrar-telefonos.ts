// T-15: después del evento, borra los teléfonos: contactos, suscripciones, planes y el contacto de la bandeja. La traza
// y la evidencia quedan (no tienen teléfonos: la conversación es un hash).
//   npm run borrar-telefonos -- --si
import { existsSync } from 'node:fs';
import { crearRegistro } from '../agente/registro.js';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL.');
  process.exit(1);
}
const base = conectar(process.env.DATABASE_URL);
try {
  await aplicarEsquemas(base, ESQUEMAS);
  const { rows } = await base.query<{ c: number; s: number }>(
    'SELECT (SELECT count(*) FROM contactos)::int AS c, (SELECT count(*) FROM suscripciones)::int AS s',
  );
  console.log(`Hay ${rows[0]?.c ?? 0} contactos y ${rows[0]?.s ?? 0} suscripciones.`);
  if (!process.argv.includes('--si')) {
    console.log('No se borró nada. Para borrar: npm run borrar-telefonos -- --si');
  } else {
    await crearRegistro(base).olvidarContactos();
    await base.query('DELETE FROM suscripciones');
    await base.query('DELETE FROM contactos');
    await base.query('DELETE FROM mensajes_procesados'); // los message_id de WhatsApp llevan el teléfono
    console.log('Listo: contactos, suscripciones, planes y message_id borrados.');
  }
} finally {
  await base.end();
}
