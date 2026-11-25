/**
 * La consola del operador (T-08): la escalera en vivo (pantalla 1), la bandeja de aprobaciones (2), la traza de cada
 * conversación (3) y el interruptor de pánico. Solo el operador entra, con usuario y clave (`OPERADOR_USUARIO`,
 * `OPERADOR_CLAVE`). Se actualiza en vivo por SSE. Con `?proyector=1` muestra solo lo que va a la pantalla grande, sin
 * controles. Nunca muestra teléfonos: la traza guarda un hash de la conversación.
 */
import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import QRCode from 'qrcode';
import type { PanelesDelNegocio } from '../agente/contrato.js';
import type { Gobierno } from '../agente/gobierno.js';
import type { Evento, Panico, Registro } from '../agente/registro.js';

export interface OpcionesConsola {
  usuario: string;
  clave: string;
  gobierno: Pick<Gobierno, 'estado' | 'aprobarSubida' | 'resolverBandeja'>;
  registro: Pick<Registro, 'eventos' | 'bandeja' | 'turnos' | 'ponerPanico' | 'marcarReversible'>;
  /** Cómo unirse: el enlace de WhatsApp del QR y el texto que se muestra al lado. */
  union: () => Promise<{ enlace: string; texto: string } | null>;
  /** Lo que la consola muestra del negocio: el subtítulo, difusión y pestaña operativa si existe. */
  negocio: { subtitulo: string; redactar: string | null; operacion?: string | null };
  /** Arma los borradores de difusión del negocio y los deja en la bandeja. */
  redactar: (() => Promise<number>) | null;
  /** Paneles operativos del negocio (visitas/reservas, alertas, inventario…). */
  paneles?: PanelesDelNegocio | null;
  registrar: (l: string) => void;
}

const ARCHIVOS: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/estilos.css': ['estilos.css', 'text/css; charset=utf-8'],
};

export function crearConsola(op: OpcionesConsola): Server {
  const autorizado = (req: IncomingMessage): boolean => {
    const h = req.headers.authorization ?? '';
    if (!h.startsWith('Basic ')) return false;
    const [u = '', ...resto] = Buffer.from(h.slice(6), 'base64').toString('utf8').split(':');
    return igual(u, op.usuario) && igual(resto.join(':'), op.clave);
  };

  return createServer((req, res) => {
    void (async () => {
      if (!op.usuario || !op.clave) return responder(res, 503, { error: 'Falta OPERADOR_USUARIO y OPERADOR_CLAVE.' });
      if (!autorizado(req)) {
        res.writeHead(401, { 'www-authenticate': 'Basic realm="consola", charset="UTF-8"' }).end('Hace falta usuario y clave.');
        return;
      }
      const url = new URL(req.url ?? '/', 'http://consola');
      const ruta = url.pathname;
      const archivo = ARCHIVOS[ruta];
      if (req.method === 'GET' && archivo) {
        const contenido = await readFile(new URL(`../consola/${archivo[0]}`, import.meta.url));
        res.writeHead(200, { 'content-type': archivo[1], 'cache-control': 'no-store' }).end(contenido);
        return;
      }
      if (req.method === 'GET' && ruta === '/api/eventos') return eventos(req, res, op.registro.eventos);
      if (req.method === 'GET' && ruta === '/api/estado') {
        const union = await op.union().catch(() => null);
        const qr = union ? await QRCode.toString(union.enlace, { type: 'svg', margin: 1 }) : null;
        return responder(res, 200, { ...(await op.gobierno.estado()), negocio: op.negocio, union: union ? { texto: union.texto, qr } : null });
      }
      if (req.method === 'GET' && ruta === '/api/bandeja') return responder(res, 200, await op.registro.bandeja('pendiente'));
      if (req.method === 'GET' && ruta === '/api/turnos') {
        return responder(res, 200, await op.registro.turnos(Math.min(Number(url.searchParams.get('limite')) || 30, 200)));
      }
      if (req.method === 'GET' && ruta === '/api/operacion') {
        if (!op.paneles) return responder(res, 404, { error: 'este negocio no declara paneles operativos' });
        return responder(res, 200, await op.paneles.ver());
      }
      if (req.method !== 'POST') return responder(res, 404, { error: 'no existe' });

      const cuerpo = await leerJson(req);
      const bandeja = /^\/api\/bandeja\/(\d+)$/.exec(ruta);
      if (bandeja) {
        const accion = cuerpo.accion === 'rechazar' ? 'rechazar' : cuerpo.accion === 'aprobar' ? 'aprobar' : null;
        if (!accion) return responder(res, 400, { error: 'accion: aprobar o rechazar' });
        const texto = typeof cuerpo.texto === 'string' ? cuerpo.texto : undefined;
        const r = await op.gobierno.resolverBandeja(Number(bandeja[1]), accion, texto);
        op.registrar(`consola: bandeja ${bandeja[1]} → ${r.motivo}`);
        return responder(res, r.ok ? 200 : 409, r);
      }
      if (ruta === '/api/panico') {
        const modo = cuerpo.modo as Panico;
        if (!['normal', 'sugerir', 'apagado'].includes(modo)) return responder(res, 400, { error: 'modo: normal, sugerir o apagado' });
        await op.registro.ponerPanico(modo);
        op.registrar(`consola: interruptor de pánico en «${modo}»`);
        return responder(res, 200, { ok: true, modo });
      }
      const funcion = /^\/api\/funciones\/([a-z_]+)\/(aprobar-subida|marca-reversible)$/.exec(ruta);
      if (funcion) {
        const [, nombre = '', accion] = funcion;
        if (accion === 'aprobar-subida') {
          const r = await op.gobierno.aprobarSubida(nombre);
          op.registrar(`consola: subida de ${nombre} → ${r.motivo}`);
          return responder(res, r.ok ? 200 : 409, r);
        }
        await op.registro.marcarReversible(nombre, cuerpo.marca === true);
        return responder(res, 200, { ok: true });
      }
      if (ruta === '/api/difusion/redactar') {
        if (!op.redactar) return responder(res, 404, { error: 'este negocio no tiene difusión' });
        return responder(res, 200, { borradores: await op.redactar() });
      }
      if (ruta === '/api/operacion/accion') {
        if (!op.paneles?.accion) return responder(res, 404, { error: 'este negocio no admite acciones operativas' });
        const seccion = typeof cuerpo.seccion === 'string' ? cuerpo.seccion : '';
        const item = typeof cuerpo.item === 'string' ? cuerpo.item : '';
        const accion = typeof cuerpo.accion === 'string' ? cuerpo.accion : '';
        if (!seccion || !item || !accion) return responder(res, 400, { error: 'faltan seccion, item o accion' });
        const r = await op.paneles.accion(seccion, item, accion);
        op.registrar(`consola: operación ${seccion}/${item} (${accion}) → ${r.motivo}`);
        op.registro.eventos.emit('evento', { tipo: 'bandeja' } satisfies Evento);
        return responder(res, r.ok ? 200 : 409, r);
      }
      return responder(res, 404, { error: 'no existe' });
    })().catch((e: unknown) => {
      op.registrar(`consola: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) responder(res, 500, { error: 'error interno' });
    });
  });
}

function eventos(req: IncomingMessage, res: ServerResponse, fuente: Registro['eventos']): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.write(': conectado\n\n');
  const enviar = (e: Evento): void => void res.write(`data: ${JSON.stringify(e)}\n\n`);
  const latido = setInterval(() => res.write(': latido\n\n'), 20_000);
  fuente.on('evento', enviar);
  req.on('close', () => {
    clearInterval(latido);
    fuente.off('evento', enviar);
  });
}

function responder(res: ServerResponse, status: number, cuerpo: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(cuerpo));
}

async function leerJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const partes: Buffer[] = [];
  let largo = 0;
  for await (const p of req) {
    largo += (p as Buffer).length;
    if (largo > 100_000) throw new Error('cuerpo demasiado grande');
    partes.push(p as Buffer);
  }
  try {
    const j: unknown = JSON.parse(Buffer.concat(partes).toString('utf8') || '{}');
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function igual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
