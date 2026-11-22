/**
 * Un entorno completo para las pruebas de punta a punta y la compuerta: Postgres en un esquema propio (se borra al
 * terminar), focos de calor sembrados, el negocio de la demo, el registro real, el gobierno real y el modelo de ensayo
 * sin red. Necesita DATABASE_URL (en CI lo da un servicio de Postgres; en local, docker compose up -d).
 */
import { randomBytes } from 'node:crypto';
import { BaseLlm, type LlmRequest, type LlmResponse } from '@google/adk';
import { crearAgente } from '../agente/agente.js';
import type { Argumentos } from '../agente/contrato.js';
import { crearGobierno } from '../agente/gobierno.js';
import { ModeloDeEnsayo } from '../agente/modelo-de-ensayo.js';
import { crearRegistro } from '../agente/registro.js';
import { aplicarEsquemas, conectar, ESQUEMAS } from '../base/postgres.js';
import { crearContactos } from '../dominio/contactos.js';
import { GUION } from '../dominio/ensayo.js';
import { cargarDia } from '../dominio/focos.js';
import { crearNegocio } from '../dominio/negocio.js';
import { CONTRATO } from '../herramientas/index.js';

export const HAY_BASE = process.env.DATABASE_URL ? false : 'sin DATABASE_URL: docker compose up -d';
export const HOY = '2026-11-20';

const ENCABEZADO =
  'id,lat,lon,data_hora_gmt,satelite,municipio,estado,pais,municipio_id,estado_id,pais_id,numero_dias_sem_chuva,precipitacao,risco_fogo,bioma,frp';
const fila = (id: string, provincia: string, departamento: string): string =>
  `${id}, -16.5, -60.9,2026-11-19 14:10:00,GOES-19,${provincia},${departamento},Bolivia,1,1,28,5,0.0,0.5,,20`;
/** El 19-nov sembrado: Chiquitos 3, José Miguel de Velasco 2, Moxos 1, Cercado en Beni 1 y en Oruro 1. */
const CSV = [
  ENCABEZADO,
  fila('c1', 'Chiquitos', 'Santa Cruz'),
  fila('c2', 'Chiquitos', 'Santa Cruz'),
  fila('c3', 'Chiquitos', 'Santa Cruz'),
  fila('v1', 'José Miguel de Velasco', 'Santa Cruz'),
  fila('v2', 'José Miguel de Velasco', 'Santa Cruz'),
  fila('m1', 'Moxos', 'El Beni'),
  fila('b1', 'Cercado', 'El Beni'),
  fila('o1', 'Cercado', 'Oruro'),
].join('\n');

/** El modelo de ensayo de la demo, con un ajuste opcional sobre su texto final (para hacerlo mentir o afirmar de más). */
export class ModeloEnsayo extends BaseLlm {
  readonly pedidos: LlmRequest[] = [];
  private readonly falso = new ModeloDeEnsayo(GUION);
  ajuste: ((texto: string) => string) | null = null;
  constructor() {
    super({ model: 'ensayo' });
  }

  async *generateContentAsync(req: LlmRequest): AsyncGenerator<LlmResponse, void> {
    this.pedidos.push(req);
    for await (const r of this.falso.generateContentAsync(req)) {
      const t = r.content?.parts?.[0]?.text;
      yield t && this.ajuste ? { ...r, content: { role: 'model', parts: [{ text: this.ajuste(t) }] } } : r;
    }
  }

  async connect(): Promise<never> {
    throw new Error('sin modo en vivo');
  }
}

/** Cambia la cifra de detecciones del borrador: el agente «miente». */
export const mentir = (t: string): string => t.replace(/hubo (\d+)/, (_, n: string) => `hubo ${Number(n) + 7}`);

export async function armarEntorno(opciones: { diasMinimos?: number } = {}) {
  const esquema = `prueba_${process.pid}_${Date.now()}_${randomBytes(2).toString('hex')}`;
  const base = conectar(process.env.DATABASE_URL ?? '', { esquema });
  await base.query(`CREATE SCHEMA ${esquema}`);
  await aplicarEsquemas(base, ESQUEMAS);
  await cargarDia(base, '2026-11-19', async () => CSV);

  const contactos = crearContactos(base, randomBytes(32));
  const negocio = crearNegocio(base, contactos);
  const registro = crearRegistro(base, CONTRATO.funciones);
  const modelo = new ModeloEnsayo();
  const agente = crearAgente({ modelo, contrato: CONTRATO, leer: (funcion, a) => negocio.leer(funcion, a), hoy: () => HOY });
  const avisos: { contactoId: number; texto: string }[] = [];
  const difusiones: { funcion: string; datos: Argumentos; texto: string }[] = [];
  const gobierno = crearGobierno({
    agente,
    negocio,
    contrato: CONTRATO,
    registro,
    hoy: () => HOY,
    diasMinimos: opciones.diasMinimos ?? 0,
    avisarAContacto: async (contactoId, texto) => void avisos.push({ contactoId, texto }),
    difundir: async (funcion, datos, texto) => {
      difusiones.push({ funcion, datos, texto });
      return { destinatarios: 1, enviados: 1 };
    },
    registrar: () => {},
  });
  const ana = await contactos.registrar('59170000001', 'Ana');
  const beto = await contactos.registrar('59170000002', 'Beto');

  /** Un mensaje de Ana (o de quien se indique). */
  const escribir = (texto: string, contactoId = ana.id) =>
    gobierno.atender({ contactoId, conversacion: `conv-${contactoId}`, texto });
  const tocar = (botonId: string, contactoId = ana.id) => gobierno.tocar({ contactoId, conversacion: `conv-${contactoId}`, botonId });
  const nivel = async (funcion: string) => (await registro.niveles())[funcion]?.nivel;

  return {
    base,
    contactos,
    negocio,
    registro,
    gobierno,
    modelo,
    avisos,
    difusiones,
    ana,
    beto,
    escribir,
    tocar,
    nivel,
    async cerrar(): Promise<void> {
      await base.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`).catch(() => {});
      await base.end();
    },
  };
}

export type Entorno = Awaited<ReturnType<typeof armarEntorno>>;
