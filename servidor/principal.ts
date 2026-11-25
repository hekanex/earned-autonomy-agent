// Arranca el agente: la base, el negocio, el webhook de PulseChat, el gobierno de cada turno y la consola.
// Es el único lugar que conecta el agente con un negocio: el contrato de `herramientas/` y la implementación de
// `dominio/`. Para otro negocio se reemplazan esas dos carpetas y este archivo no cambia.
//   npm start      (lee .env; ver .env.example)      Para que PulseChat llegue a esta máquina:  ngrok http 3000
import { existsSync } from 'node:fs';
import { crearAgente, hoyEn } from '../agente/agente.js';
import { crearGobierno } from '../agente/gobierno.js';
import { ModeloDeEnsayo } from '../agente/modelo-de-ensayo.js';
import { crearRegistro } from '../agente/registro.js';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { registroEnBase } from '../canal/duplicados.js';
import { crearClientePulseChat } from '../canal/pulsechat.js';
import type { Dominio } from '../agente/contrato.js';
import { crearServidorWebhook } from '../canal/servidor-webhook.js';
import { crearDominio } from '../dominio/index.js';
import { CONTRATO } from '../herramientas/index.js';
import { crearAtencion, enmascarar, idDeConversacion } from './atender.js';
import { leerConfiguracion, type Configuracion } from './configuracion.js';
import { crearConsola } from './consola.js';
import { crearDifusion } from './difusion.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const registrar = (l: string): void =>
  console.log(`${new Date().toLocaleTimeString('es-BO', { timeZone: CONTRATO.reloj.zona, hourCycle: 'h23' })}  ${l}`);

let cfg: Configuracion;
try {
  cfg = leerConfiguracion(process.env);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const base = conectar(cfg.baseDeDatos);
let dominio: Dominio;
try {
  dominio = crearDominio({ base, claveTelefonos: cfg.claveTelefonos, registrar: (l) => registrar(enmascarar(l)) });
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
await aplicarEsquemas(base, ESQUEMAS);

const linea = cfg.pulsechat.linea;
const pulsechat = crearClientePulseChat({ clave: cfg.pulsechat.clave, base: cfg.pulsechat.api });
const { negocio } = dominio;
const registro = crearRegistro(base, CONTRATO.funciones);
const difusion = dominio.difusion ? crearDifusion({ difusion: dominio.difusion, registro, pulsechat, linea, registrar }) : null;

let modelo: string | ModeloDeEnsayo = cfg.modelo;
if (cfg.modelo === 'falso') {
  if (!dominio.ensayo) {
    console.error('GEMINI_MODEL=falso necesita el guion de ensayo del negocio (dominio/index.ts).');
    process.exit(1);
  }
  modelo = new ModeloDeEnsayo(dominio.ensayo);
}
const hoy = (): string => hoyEn(CONTRATO.reloj.zona);
const agente = crearAgente({ modelo, contrato: CONTRATO, leer: (funcion, argumentos) => negocio.leer(funcion, argumentos), hoy });
const gobierno = crearGobierno({
  agente,
  negocio,
  contrato: CONTRATO,
  registro,
  hoy,
  diasMinimos: cfg.diasMinimos,
  avisarAContacto: async (id, texto) => {
    const telefono = await negocio.contactos.telefono(id);
    if (telefono) {
      agente.anotar?.(idDeConversacion(telefono), `Resolución del operador enviada al contacto: ${texto}`);
      await pulsechat.enviar(linea, telefono, { type: 'text', text: texto });
    }
  },
  difundir: (funcion, datos, texto) =>
    difusion ? difusion.difundir(funcion, datos, texto) : Promise.reject(new Error('este negocio no tiene difusión')),
  registrar,
});

// Los datos del negocio: al arrancar y cada tanto. Si entró algo nuevo, se arman los borradores de difusión.
async function actualizar(alArrancar: boolean): Promise<void> {
  if (!dominio.actualizar) return;
  const hubo = await dominio.actualizar.correr(alArrancar).catch((e: unknown) => {
    registrar(`datos del negocio: ${enmascarar(e instanceof Error ? e.message : String(e))}`);
    return false;
  });
  if (hubo && difusion) await difusion.redactar().catch((e: unknown) => registrar(`difusión: ${enmascarar(String(e))}`));
}
void actualizar(true);
if (dominio.actualizar) setInterval(() => void actualizar(false), dominio.actualizar.cadaMs).unref();

const webhook = crearServidorWebhook({
  secreto: cfg.pulsechat.secreto,
  registrar,
  alRecibir: crearAtencion({
    linea,
    gobierno,
    contactos: negocio.contactos,
    textos: CONTRATO.textos,
    pulsechat,
    procesados: registroEnBase(base),
    registrar,
  }),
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
  negocio: {
    subtitulo: CONTRATO.consola.subtitulo,
    redactar: difusion ? (CONTRATO.consola.redactar ?? 'Redactar borradores') : null,
    operacion: dominio.paneles ? (CONTRATO.consola.operacion ?? '4 · Operación') : null,
  },
  redactar: difusion ? () => difusion.redactar() : null,
  paneles: dominio.paneles ?? null,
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
