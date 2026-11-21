// Arranca el agente: la base, la carga de INPE, el webhook de PulseChat y las respuestas.   npm start
// Lee .env (ver .env.example). Para que PulseChat llegue a esta máquina:  ngrok http 3000
import { existsSync } from 'node:fs';
import { crearAgente } from '../agente/agente.js';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { registroEnBase } from '../canal/duplicados.js';
import { crearClientePulseChat } from '../canal/pulsechat.js';
import { crearServidorWebhook } from '../canal/servidor-webhook.js';
import { cargarDia, consultarFocos, fechasCargadas } from '../dominio/focos.js';
import { ultimosDias } from '../dominio/inpe.js';
import { crearAtencion, enmascarar } from './atender.js';
import { leerConfiguracion, type Configuracion } from './configuracion.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const registrar = (l: string): void =>
  console.log(`${new Date().toLocaleTimeString('es-BO', { timeZone: 'America/La_Paz', hourCycle: 'h23' })}  ${l}`);

let cfg: Configuracion;
try {
  cfg = leerConfiguracion(process.env);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const base = conectar(cfg.baseDeDatos);
await aplicarEsquemas(base, ESQUEMAS);

// INPE: los últimos 3 días al arrancar; después, cada hora, hoy y ayer (el archivo del día crece durante el día).
async function cargarInpe(dias: number): Promise<void> {
  for (const fecha of ultimosDias(dias)) {
    try {
      const r = await cargarDia(base, fecha);
      if (r.estado === 'cargada') registrar(`INPE ${fecha}: ${r.filas} detecciones en Bolivia`);
      if (r.estado === 'sin_archivo') registrar(`INPE ${fecha}: todavía no publicado`);
    } catch (e) {
      registrar(`INPE ${fecha}: no se pudo cargar (${enmascarar(e instanceof Error ? e.message : String(e))})`);
    }
  }
}
void cargarInpe(3).then(async () => registrar(`días cargados: ${(await fechasCargadas(base)).slice(0, 5).join(', ') || 'ninguno'}`));
setInterval(() => void cargarInpe(2), 60 * 60 * 1000).unref();

const pulsechat = crearClientePulseChat({ clave: cfg.pulsechat.clave, base: cfg.pulsechat.api });
const agente = crearAgente({
  modelo: cfg.modelo,
  implementaciones: { consultar_focos: (consulta) => consultarFocos(base, consulta) },
});
const servidor = crearServidorWebhook({
  secreto: cfg.pulsechat.secreto,
  registrar,
  alRecibir: crearAtencion({
    linea: cfg.pulsechat.linea,
    agente,
    pulsechat,
    procesados: registroEnBase(base),
    registrar,
  }),
});

const linea = cfg.pulsechat.linea === 'sandbox' ? 'sandbox' : `instancia ${cfg.pulsechat.linea.slice(0, 8)}`;
servidor.listen(cfg.puerto, () => {
  registrar(`webhook en http://localhost:${cfg.puerto}/webhook · línea: ${linea} · modelo: ${cfg.modelo}`);
  registrar(`para que PulseChat llegue a esta máquina: ngrok http ${cfg.puerto}  (y en el panel, el webhook apuntando a <url de ngrok>/webhook)`);
});

if (cfg.pulsechat.linea === 'sandbox') {
  // Además de decir cómo unirse, comprueba la clave al arrancar.
  pulsechat.codigoDeUnion().then(
    ({ codigo, numero }) =>
      registrar(`sandbox: mandá «join ${codigo}» al ${numero ? `+${numero.replace(/^\+/, '')}` : 'número del sandbox'} desde tu WhatsApp (la sesión dura 72 h; hasta 50 respuestas por día)`),
    (e: unknown) => registrar(`sandbox: no pude leer el código de unión (${e instanceof Error ? e.message : e}). Revisá PULSECHAT_API_KEY.`),
  );
}

function cerrar(): void {
  registrar('cerrando');
  servidor.close();
  servidor.closeAllConnections();
  void base.end().finally(() => process.exit(0));
}
process.once('SIGINT', cerrar);
process.once('SIGTERM', cerrar);
