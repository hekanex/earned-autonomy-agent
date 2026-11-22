// T-15: después del evento, borra los teléfonos: los contactos del negocio y lo que cuelga de ellos, los planes y el
// contacto de la bandeja. La traza y la evidencia quedan (no tienen teléfonos: la conversación es un hash).
//   npm run borrar-telefonos -- --si
import { existsSync } from 'node:fs';
import { crearRegistro } from '../agente/registro.js';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { olvidarContactos, resumenDeContactos } from '../dominio/index.js';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL.');
  process.exit(1);
}
const base = conectar(process.env.DATABASE_URL);
try {
  await aplicarEsquemas(base, ESQUEMAS);
  console.log(await resumenDeContactos(base));
  if (!process.argv.includes('--si')) {
    console.log('No se borró nada. Para borrar: npm run borrar-telefonos -- --si');
  } else {
    await crearRegistro(base).olvidarContactos();
    await olvidarContactos(base);
    await base.query('DELETE FROM mensajes_procesados'); // los message_id de WhatsApp llevan el teléfono
    console.log('Listo: contactos (con lo que cuelga de ellos), planes y message_id borrados.');
  }
} finally {
  await base.end();
}
