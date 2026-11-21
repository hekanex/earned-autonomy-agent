// Arranca el agente: la base, la carga de INPE, el webhook de PulseChat, el gobierno de cada turno y la consola.
//   npm start      (lee .env; ver .env.example)      Para que PulseChat llegue a esta máquina:  ngrok http 3000
import { existsSync } from 'node:fs';
import { crearAgente, hoyEnBolivia } from '../agente/agente.js';
import { crearGobierno } from '../agente/gobierno.js';
import { ModeloFalso } from '../agente/modelo-falso.js';
import { crearRegistro } from '../agente/registro.js';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { registroEnBase } from '../canal/duplicados.js';
import { crearClientePulseChat } from '../canal/pulsechat.js';
import { crearServidorWebhook } from '../canal/servidor-webhook.js';
import { crearContactos, leerClave } from '../dominio/contactos.js';
import { cargarDia, fechasCargadas } from '../dominio/focos.js';
import { ultimosDias } from '../dominio/inpe.js';
import { crearNegocio } from '../dominio/negocio.js';
import { crearAlertas } from './alertas.js';
import { crearAtencion, enmascarar } from './atender.js';
import { leerConfiguracion, type Configuracion } from './configuracion.js';
import { crearConsola } from './consola.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const registrar = (l: string): void =>
  console.log(`${new Date().toLocaleTimeString('es-BO', { timeZone: 'America/La_Paz', hourCycle: 'h23' })}  ${l}`);

let cfg: Configuracion;
let claveTelefonos: Buffer;
try {
  cfg = leerConfiguracion(process.env);
  claveTelefonos = leerClave(cfg.claveTelefonos);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const base = conectar(cfg.baseDeDatos);
await aplicarEsquemas(base, ESQUEMAS);

const linea = cfg.pulsechat.linea;
const pulsechat = crearClientePulseChat({ clave: cfg.pulsechat.clave, base: cfg.pulsechat.api });
const contactos = crearContactos(base, claveTelefonos);
const negocio = crearNegocio(base, contactos);
const registro = crearRegistro(base);
const alertas = crearAlertas({ base, contactos, registro, pulsechat, linea, registrar });
const agente = crearAgente({
  modelo: cfg.modelo === 'falso' ? new ModeloFalso() : cfg.modelo,
  implementaciones: { consultar_focos: (c) => negocio.consultarFocos(c) },
});
const gobierno = crearGobierno({
  agente,
  negocio,
  registro,
  hoy: hoyEnBolivia,
  diasMinimos: cfg.diasMinimos,
  avisarAContacto: async (id, texto) => {
    const telefono = await contactos.telefono(id);
    if (telefono) await pulsechat.enviar(linea, telefono, { type: 'text', text: texto });
  },
  difundir: (datos, texto) => alertas.difundir(datos, texto),
  registrar,
});

// INPE: los últimos 3 días al arrancar; después, cada hora, hoy y ayer (el archivo del día crece durante el día). Con
// cada carga nueva se arman los borradores de alerta para los suscriptores (F-4).
async function cargarInpe(dias: number): Promise<void> {
  let hubo = false;
  for (const fecha of ultimosDias(dias)) {
    try {
      const r = await cargarDia(base, fecha);
      if (r.estado === 'cargada') {
        hubo = true;
        registrar(`INPE ${fecha}: ${r.filas} detecciones en Bolivia`);
      }
      if (r.estado === 'sin_archivo') registrar(`INPE ${fecha}: todavía no publicado`);
    } catch (e) {
      registrar(`INPE ${fecha}: no se pudo cargar (${enmascarar(e instanceof Error ? e.message : String(e))})`);
    }
  }
  if (hubo) await alertas.redactar().catch((e: unknown) => registrar(`alertas: ${enmascarar(String(e))}`));
}
void cargarInpe(3).then(async () => registrar(`días cargados: ${(await fechasCargadas(base)).slice(0, 5).join(', ') || 'ninguno'}`));
setInterval(() => void cargarInpe(2), 60 * 60 * 1000).unref();

const webhook = crearServidorWebhook({
  secreto: cfg.pulsechat.secreto,
  registrar,
  alRecibir: crearAtencion({ linea, gobierno, contactos: negocio.contactos, pulsechat, procesados: registroEnBase(base), registrar }),
});
const nombreLinea = linea === 'sandbox' ? 'sandbox' : `instancia ${linea.slice(0, 8)}`;
webhook.listen(cfg.puerto, () => {
  registrar(`webhook en http://localhost:${cfg.puerto}/webhook · línea: ${nombreLinea} · modelo: ${cfg.modelo} · reloj de la escalera: ${cfg.diasMinimos} días`);
  registrar(`para que PulseChat llegue a esta máquina: ngrok http ${cfg.puerto}  (y en el panel, el webhook apuntando a <url de ngrok>/webhook)`);
});

// Cómo unirse, para el QR de la consola. En el sandbox sale de la API (y de paso comprueba la clave al arrancar).
let union: { enlace: string; texto: string } | null = null;
if (linea === 'sandbox') {
  pulsechat.codigoDeUnion().then(
    ({ codigo, numero }) => {
      const n = (numero ?? '').replace(/\D/g, '');
      union = n ? { enlace: `https://wa.me/${n}?text=${encodeURIComponent(`join ${codigo}`)}`, texto: `Escaneá o mandá «join ${codigo}» al +${n}` } : null;
      registrar(`sandbox: mandá «join ${codigo}» al ${n ? `+${n}` : 'número del sandbox'} desde tu WhatsApp (la sesión dura 72 h; hasta 50 respuestas por día)`);
    },
    (e: unknown) => registrar(`sandbox: no pude leer el código de unión (${e instanceof Error ? e.message : e}). Revisá PULSECHAT_API_KEY.`),
  );
} else if (cfg.numeroDeLaLinea) {
  union = { enlace: `https://wa.me/${cfg.numeroDeLaLinea}?text=${encodeURIComponent('Hola')}`, texto: `Escaneá o escribile al +${cfg.numeroDeLaLinea}` };
}

const consola = crearConsola({
  usuario: cfg.consola.usuario,
  clave: cfg.consola.clave,
  gobierno,
  registro,
  union: async () => union,
  redactarAlertas: () => alertas.redactar(),
  registrar,
});
consola.listen(cfg.consola.puerto, cfg.consola.host, () =>
  registrar(
    cfg.consola.usuario && cfg.consola.clave
      ? `consola en http://${cfg.consola.host}:${cfg.consola.puerto} (proyector: ?proyector=1)`
      : 'consola: falta OPERADOR_USUARIO y OPERADOR_CLAVE en .env',
  ),
);

function cerrar(): void {
  registrar('cerrando');
  for (const s of [webhook, consola]) {
    s.close();
    s.closeAllConnections();
  }
  void base.end().finally(() => process.exit(0));
}
process.once('SIGINT', cerrar);
process.once('SIGTERM', cerrar);
