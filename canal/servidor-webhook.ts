/**
 * El receptor del webhook de PulseChat: `POST /webhook`. Verifica la firma sobre el cuerpo crudo, contesta 200 enseguida
 * (si tarda o falla, PulseChat reintenta y a las 20 fallas seguidas pausa el webhook) y recién después le pasa el evento
 * al agente. `GET /salud` responde `ok`.
 */
import { createServer, type Server } from 'node:http';
import { leerSobre, type Sobre } from './eventos.js';
import { firmaValida } from './firma.js';

/** Un evento de PulseChat pesa unos pocos KB: más que esto no es de PulseChat. */
const MAXIMO_CUERPO = 1_000_000;

export interface OpcionesWebhook {
  secreto: string;
  /** Se llama después de contestar 200: lo que tarde el agente no hace reintentar a PulseChat. */
  alRecibir: (sobre: Sobre) => Promise<void> | void;
  registrar?: (linea: string) => void;
}

export function crearServidorWebhook(op: OpcionesWebhook): Server {
  const registrar = op.registrar ?? ((l: string) => console.log(l));
  return createServer((req, res) => {
    const ruta = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && ruta === '/salud') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    if (req.method !== 'POST' || ruta !== '/webhook') {
      res.writeHead(404).end();
      return;
    }
    const partes: Buffer[] = [];
    let largo = 0;
    let excedido = false;
    req.on('data', (parte: Buffer) => {
      if (excedido) return;
      largo += parte.length;
      if (largo > MAXIMO_CUERPO) {
        excedido = true;
        res.writeHead(413, { connection: 'close' }).end();
        return;
      }
      partes.push(parte);
    });
    req.on('end', () => {
      if (excedido) return;
      const crudo = Buffer.concat(partes); // la firma se calcula sobre estos bytes exactos
      const encabezado = req.headers['x-pulsechat-signature'];
      if (!firmaValida(crudo, Array.isArray(encabezado) ? encabezado[0] : encabezado, op.secreto)) {
        registrar('webhook: firma inválida, descartado');
        res.writeHead(401).end('firma inválida'); // nunca se procesa un cuerpo que no verificó
        return;
      }
      res.writeHead(200).end('ok');
      const sobre = leerSobre(crudo.toString('utf8'));
      if (!sobre) {
        registrar('webhook: cuerpo firmado pero ilegible, descartado');
        return;
      }
      Promise.resolve()
        .then(() => op.alRecibir(sobre))
        .catch((e: unknown) => registrar(`webhook: falló la atención de ${sobre.event}: ${e instanceof Error ? e.message : String(e)}`));
    });
  });
}
