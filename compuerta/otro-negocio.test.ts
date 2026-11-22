/**
 * El mismo agente con otro negocio: una tienda de juguete, en memoria, sin `herramientas/` ni `dominio/` (lo verifica
 * `npm run check:frontera`). Es la prueba de lo que dice el cierre de la charla: para cambiar de negocio alcanza con otro
 * contrato y otra implementación; el agente, el gobierno, la escalera, el juez y el registro quedan iguales.
 * Postgres real (solo las tablas del agente, en un esquema propio) y un modelo de ensayo sin red.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { BaseLlm, type LlmRequest, type LlmResponse } from '@google/adk';
import { z } from 'zod';
import { crearAgente } from '../agente/agente.js';
import type { Contrato, GuionDeEnsayo, Negocio } from '../agente/contrato.js';
import { crearGobierno } from '../agente/gobierno.js';
import { ModeloDeEnsayo } from '../agente/modelo-de-ensayo.js';
import { crearRegistro } from '../agente/registro.js';
import { aplicarEsquemas, conectar } from '../base/postgres.js';

const HAY_BASE = process.env.DATABASE_URL ? false : 'sin DATABASE_URL: docker compose up -d';

const CONTRATO: Contrato = {
  nombre: 'tienda',
  funciones: [
    {
      nombre: 'consultar_stock',
      descripcion: 'Cuántas unidades hay de un producto.',
      clase: 'lectura',
      nivelInicial: 'sugerir',
      parametros: z.object({ producto: z.string() }),
      juzgada: true,
    },
    {
      nombre: 'reservar',
      descripcion: 'Reserva una unidad de un producto para el contacto.',
      clase: 'escritura_reversible',
      nivelInicial: 'confirmar',
      parametros: z.object({ producto: z.string() }),
    },
    { nombre: 'anunciar_oferta', descripcion: 'Avisa una oferta a todos los clientes.', clase: 'escritura_publica', nivelInicial: 'sugerir', soloOperador: true },
  ],
  instruccion: 'Sos el asistente de una tienda. Para cualquier cifra usá consultar_stock.',
  reloj: { zona: 'America/La_Paz', rotulo: 'hora de la tienda' },
  textos: { sinRespuesta: 'Preguntame por el stock de un producto.', soloTexto: 'Solo leo texto.', aviso: 'Hola, soy la tienda de prueba.', borrado: 'Borramos tu número.' },
  afirmaHecho: /\b(te (lo )?reserv\w*|ya (esta|está) reservad\w*)\b/i,
  ejemplos: ['¿Cuánta yerba hay?'],
  consola: { subtitulo: 'Tienda de prueba' },
};

const STOCK = new Map([
  ['yerba', 12],
  ['cafe', 0],
]);
const productoDe = (t: string): string | undefined => [...STOCK.keys()].find((p) => t.toLowerCase().includes(p));

/** La tienda: el stock es la fuente de verdad del juez. */
function crearTienda() {
  const reservas: { contactoId: number; producto: string }[] = [];
  const negocio: Negocio = {
    async leer(funcion, a) {
      if (funcion !== 'consultar_stock') throw new Error(`lectura desconocida: ${funcion}`);
      const p = String(a.producto);
      return STOCK.has(p) ? { estado: 'ok', producto: p, unidades: STOCK.get(p) } : { estado: 'no_encontrado', buscado: p };
    },
    async juzgar(pregunta, borrador) {
      const p = productoDe(pregunta);
      if (!p) return { aplica: false, motivo: 'no pregunta por un producto' };
      const unidades = STOCK.get(p) ?? 0;
      const acuerdo = new RegExp(`\\b${unidades}\\b`).test(borrador);
      return { aplica: true, acuerdo, motivo: acuerdo ? 'coincide' : 'no coincide', respuestaCorrecta: `Hay ${unidades} unidades de ${p}.` };
    },
    async preparar(_funcion, _contactoId, a) {
      const p = String(a.producto);
      if (!STOCK.get(p)) return { estado: 'sin_efecto', motivo: `no hay ${p}` };
      return { estado: 'lista', argumentos: { producto: p }, resumen: `reservarte una unidad de ${p}` };
    },
    async ejecutar(funcion, contactoId, a) {
      reservas.push({ contactoId, producto: String(a.producto) });
      return { id: `T-${reservas.length}`, funcion, resumen: `reservada una unidad de ${String(a.producto)}`, en: new Date().toISOString() };
    },
    contactos: {
      async registrar() {
        return { id: 1, nuevo: false };
      },
      async telefono() {
        return null;
      },
      async borrar() {},
    },
  };
  return { negocio, reservas };
}

const GUION: GuionDeEnsayo = {
  pedir(texto, ofrecidas) {
    const p = productoDe(texto);
    if (p && /reserv/i.test(texto) && ofrecidas.includes('reservar')) return { llamar: 'reservar', argumentos: { producto: p } };
    if (p && ofrecidas.includes('consultar_stock')) return { llamar: 'consultar_stock', argumentos: { producto: p } };
    return { texto: 'Preguntame por el stock de un producto.' };
  },
  redactar(funcion, r) {
    if (funcion === 'consultar_stock' && r.estado === 'ok') return `Hay ${String(r.unidades)} unidades de ${String(r.producto)}.`;
    if (r.estado === 'pendiente_confirmacion') return `¿Querés ${String(r.resumen)}? Confirmá con los botones.`;
    return 'No pude.';
  },
};

/** El modelo de ensayo de la tienda: anota qué herramientas vio y puede «mentir». */
class ModeloDeLaTienda extends BaseLlm {
  readonly vistas: string[][] = [];
  ajuste: ((t: string) => string) | null = null;
  private readonly ensayo = new ModeloDeEnsayo(GUION);
  constructor() {
    super({ model: 'tienda' });
  }

  async *generateContentAsync(req: LlmRequest): AsyncGenerator<LlmResponse, void> {
    this.vistas.push(Object.keys(req.toolsDict).sort());
    for await (const r of this.ensayo.generateContentAsync(req)) {
      const t = r.content?.parts?.[0]?.text;
      yield t && this.ajuste ? { ...r, content: { role: 'model', parts: [{ text: this.ajuste(t) }] } } : r;
    }
  }

  async connect(): Promise<never> {
    throw new Error('sin modo en vivo');
  }
}

async function conTienda(
  f: (t: { gobierno: ReturnType<typeof crearGobierno>; registro: ReturnType<typeof crearRegistro>; modelo: ModeloDeLaTienda; reservas: { contactoId: number; producto: string }[] }) => Promise<void>,
): Promise<void> {
  const esquema = `tienda_${process.pid}_${Date.now()}_${randomBytes(2).toString('hex')}`;
  const base = conectar(process.env.DATABASE_URL ?? '', { esquema });
  await base.query(`CREATE SCHEMA ${esquema}`);
  try {
    await aplicarEsquemas(base, [new URL('../agente/esquema.sql', import.meta.url)]);
    const { negocio, reservas } = crearTienda();
    const registro = crearRegistro(base, CONTRATO.funciones);
    const modelo = new ModeloDeLaTienda();
    const agente = crearAgente({ modelo, contrato: CONTRATO, leer: (funcion, a) => negocio.leer(funcion, a), hoy: () => '2026-11-28' });
    const gobierno = crearGobierno({
      agente,
      negocio,
      contrato: CONTRATO,
      registro,
      hoy: () => '2026-11-28',
      diasMinimos: 0,
      avisarAContacto: async () => {},
      difundir: async () => ({ destinatarios: 0, enviados: 0 }),
      registrar: () => {},
    });
    await f({ gobierno, registro, modelo, reservas });
  } finally {
    await base.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`).catch(() => {});
    await base.end();
  }
}

const preguntar = (g: ReturnType<typeof crearGobierno>, texto: string, contactoId = 1) => g.atender({ contactoId, conversacion: `c${contactoId}`, texto });

test('otro negocio: la lectura juzgada sale «✓ verificado»; si el agente se equivoca, sale la respuesta correcta', { skip: HAY_BASE }, () =>
  conTienda(async ({ gobierno, registro, modelo }) => {
    const bien = await preguntar(gobierno, '¿Cuánta yerba hay?');
    assert.equal(bien.mensaje.text, 'Hay 12 unidades de yerba.\n\n✓ verificado');
    modelo.ajuste = (t) => t.replace('12', '20');
    const mal = await preguntar(gobierno, '¿Cuánta yerba hay?');
    assert.equal(mal.mensaje.text, 'Hay 12 unidades de yerba.\n\n✓ verificado con la base');
    const ev = await registro.evidencia('consultar_stock');
    assert.deepEqual([ev.casos, ev.acuerdos], [2, 1]);
  }),
);

test('otro negocio: la escritura en confirmar congela el plan y el «Sí» la ejecuta con recibo; afirmar de más no sale', { skip: HAY_BASE }, () =>
  conTienda(async ({ gobierno, modelo, reservas }) => {
    const s = await preguntar(gobierno, 'Reservame yerba', 7);
    assert.equal(s.mensaje.type, 'buttons');
    const si = s.mensaje.type === 'buttons' ? (s.mensaje.buttons[0]?.id ?? '') : '';
    const r = await gobierno.tocar({ contactoId: 7, conversacion: 'c7', botonId: si });
    assert.equal(r?.mensaje.text, 'Listo: reservada una unidad de yerba. Recibo T-1.');
    assert.deepEqual(reservas, [{ contactoId: 7, producto: 'yerba' }]);

    modelo.ajuste = () => 'Listo, te reservé yerba.';
    const hola = await preguntar(gobierno, 'hola');
    assert.equal(hola.mensaje.text, 'Todavía no hice ningún cambio.');
  }),
);

test('otro negocio: un contacto nunca ve la función del operador, y la escalera es la misma (sube sola con 50 casos)', { skip: HAY_BASE }, () =>
  conTienda(async ({ gobierno, registro, modelo }) => {
    for (let i = 0; i < 50; i++) await preguntar(gobierno, '¿Cuánta yerba hay?');
    assert.deepEqual(modelo.vistas[0], ['consultar_stock', 'reservar']);
    assert.ok(modelo.vistas.every((v) => !v.includes('anunciar_oferta')));
    assert.equal((await registro.niveles()).consultar_stock?.nivel, 'ejecutar_solo');
    const est = await gobierno.estado();
    assert.deepEqual(
      est.funciones.map((f) => [f.funcion, f.nivel]),
      [
        ['consultar_stock', 'ejecutar_solo'],
        ['reservar', 'confirmar'],
        ['anunciar_oferta', 'sugerir'],
      ],
    );
  }),
);
