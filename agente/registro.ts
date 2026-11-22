/**
 * Lo que el agente guarda en la base: niveles, evidencia, cambios de nivel, traza de turnos, planes congelados, la
 * bandeja del operador y el interruptor de pánico. Cada cambio se avisa por `eventos` (la consola lo muestra en vivo).
 */
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Base } from '../base/postgres.js';
import type { FuncionDelNegocio, Nivel } from './contrato.js';
import type { Evidencia } from './escalera.js';

export type Panico = 'normal' | 'sugerir' | 'apagado';

export interface Plan {
  id: string;
  contactoId: number;
  funcion: string;
  argumentos: Record<string, unknown>;
  resumen: string;
  hash: string;
  estado: string;
  creadoEn: Date;
}

export interface ItemBandeja {
  id: number;
  tipo: 'escritura' | 'difusion';
  funcion: string;
  contactoId: number | null;
  argumentos: Record<string, unknown>;
  borrador: string;
  datos: Record<string, unknown>;
  estado: string;
  creadoEn: Date;
}

export type Evento =
  | { tipo: 'turno'; id: number }
  | { tipo: 'evidencia'; funcion: string; acuerdo: boolean }
  | { tipo: 'nivel'; funcion: string; de: Nivel; a: Nivel; motivo: string; quien: string }
  | { tipo: 'bandeja' }
  | { tipo: 'panico'; modo: Panico };

/** El hash de un plan: la función, los argumentos y el contacto. Si algo cambia, el plan ya no es el que se confirmó. */
export function hashDePlan(funcion: string, argumentos: Record<string, unknown>, contactoId: number): string {
  const ordenados = Object.fromEntries(Object.entries(argumentos).sort(([a], [b]) => a.localeCompare(b)));
  return createHash('sha256').update(JSON.stringify({ funcion, argumentos: ordenados, contactoId })).digest('hex');
}

/** `funciones`: las del contrato (sin fila en `niveles`, rige el nivel inicial de cada una). */
export function crearRegistro(base: Base, funciones: readonly FuncionDelNegocio[] = []) {
  const eventos = new EventEmitter();
  eventos.setMaxListeners(100);
  const avisar = (e: Evento): void => void eventos.emit('evento', e);

  return {
    eventos,

    async panico(): Promise<Panico> {
      const { rows } = await base.query<{ valor: Panico }>(`SELECT valor FROM ajustes WHERE clave = 'panico'`);
      return rows[0]?.valor ?? 'normal';
    },
    async ponerPanico(modo: Panico): Promise<void> {
      await base.query(
        `INSERT INTO ajustes (clave, valor) VALUES ('panico', $1::jsonb)
         ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, cambiado_en = now()`,
        [JSON.stringify(modo)],
      );
      avisar({ tipo: 'panico', modo });
    },

    /** El nivel vigente y la marca de reversible de cada función del contrato. */
    async niveles(): Promise<Record<string, { nivel: Nivel; marcaReversible: boolean }>> {
      const { rows } = await base.query<{ funcion: string; nivel: Nivel; marca_reversible: boolean }>('SELECT * FROM niveles');
      const guardados = new Map(rows.map((r) => [r.funcion, r]));
      return Object.fromEntries(
        funciones.map((f) => {
          const g = guardados.get(f.nombre);
          return [f.nombre, { nivel: g?.nivel ?? f.nivelInicial, marcaReversible: g?.marca_reversible ?? false }];
        }),
      );
    },
    /**
     * Cambia el nivel solo si sigue en `de`: con muchos mensajes a la vez, varias evaluaciones ven «sube» al mismo tiempo
     * y solo una puede aplicarlo. Devuelve si lo cambió.
     */
    async cambiarNivel(funcion: string, de: Nivel, a: Nivel, motivo: string, quien: string): Promise<boolean> {
      if (de === a) return false;
      const inicial = funciones.find((f) => f.nombre === funcion)?.nivelInicial ?? 'sugerir';
      const cliente = await base.connect();
      try {
        await cliente.query('BEGIN');
        await cliente.query('INSERT INTO niveles (funcion, nivel) VALUES ($1, $2) ON CONFLICT (funcion) DO NOTHING', [funcion, inicial]);
        const r = await cliente.query('UPDATE niveles SET nivel = $3, cambiado_en = now() WHERE funcion = $1 AND nivel = $2', [funcion, de, a]);
        if (r.rowCount !== 1) {
          await cliente.query('ROLLBACK');
          return false;
        }
        await cliente.query('INSERT INTO cambios_nivel (funcion, de, a, motivo, quien) VALUES ($1, $2, $3, $4, $5)', [funcion, de, a, motivo, quien]);
        await cliente.query('COMMIT');
      } catch (e) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        cliente.release();
      }
      avisar({ tipo: 'nivel', funcion, de, a, motivo, quien });
      return true;
    },
    async marcarReversible(funcion: string, marca: boolean): Promise<void> {
      const actual = (await this.niveles())[funcion]?.nivel ?? 'sugerir';
      await base.query(
        `INSERT INTO niveles (funcion, nivel, marca_reversible) VALUES ($1, $2, $3)
         ON CONFLICT (funcion) DO UPDATE SET marca_reversible = EXCLUDED.marca_reversible`,
        [funcion, actual, marca],
      );
    },
    async cambiosDeNivel(limite = 20): Promise<{ funcion: string; de: string; a: string; motivo: string; quien: string; en: Date }[]> {
      const { rows } = await base.query('SELECT funcion, de, a, motivo, quien, en FROM cambios_nivel ORDER BY id DESC LIMIT $1', [limite]);
      return rows;
    },

    async registrarEvidencia(e: {
      funcion: string;
      turnoId: number | null;
      acuerdo: boolean;
      motivo: string;
      nivel: Nivel;
      origen?: 'real' | 'sintetico';
    }): Promise<void> {
      await base.query('INSERT INTO evidencia (funcion, turno_id, acuerdo, motivo, nivel, origen) VALUES ($1, $2, $3, $4, $5, $6)', [
        e.funcion,
        e.turnoId,
        e.acuerdo,
        e.motivo,
        e.nivel,
        e.origen ?? 'real',
      ]);
      avisar({ tipo: 'evidencia', funcion: e.funcion, acuerdo: e.acuerdo });
    },

    /** La evidencia de una función tal como la pide la escalera. Solo cuentan los casos reales. */
    async evidencia(funcion: string): Promise<Omit<Evidencia, 'clase' | 'nivel' | 'marcaReversible'> & { sinteticos: number }> {
      const { rows } = await base.query<{ casos: number; acuerdos: number; mal: number; primer: Date | null }>(
        `SELECT count(*)::int AS casos, count(*) FILTER (WHERE acuerdo)::int AS acuerdos,
                count(*) FILTER (WHERE escritura_mal)::int AS mal, min(en) AS primer
           FROM evidencia
          WHERE funcion = $1 AND origen = 'real'
            AND en > coalesce((SELECT max(en) FROM cambios_nivel WHERE funcion = $1), '-infinity'::timestamptz)`,
        [funcion],
      );
      const ventana = await base.query<{ casos: number; correcciones: number }>(
        `SELECT count(*)::int AS casos, count(*) FILTER (WHERE NOT acuerdo)::int AS correcciones
           FROM (SELECT acuerdo FROM evidencia WHERE funcion = $1 AND origen = 'real' ORDER BY id DESC LIMIT 50) x`,
        [funcion],
      );
      const sint = await base.query<{ n: number }>(`SELECT count(*)::int AS n FROM evidencia WHERE funcion = $1 AND origen = 'sintetico'`, [
        funcion,
      ]);
      const r = rows[0];
      return {
        funcion,
        casos: r?.casos ?? 0,
        acuerdos: r?.acuerdos ?? 0,
        escriturasMal: r?.mal ?? 0,
        primerDia: r?.primer ?? null,
        ventana: ventana.rows[0] ?? { casos: 0, correcciones: 0 },
        sinteticos: sint.rows[0]?.n ?? 0,
      };
    },

    async abrirTurno(conversacion: string, entrante: string): Promise<number> {
      const { rows } = await base.query<{ id: number }>('INSERT INTO turnos (conversacion, entrante) VALUES ($1, $2) RETURNING id', [
        conversacion,
        entrante,
      ]);
      const id = rows[0]?.id;
      if (id === undefined) throw new Error('no se pudo abrir el turno');
      return id;
    },
    async cerrarTurno(id: number, respuesta: string, traza: object, ms: number): Promise<void> {
      await base.query('UPDATE turnos SET respuesta = $2, traza = $3, ms = $4 WHERE id = $1', [id, respuesta, JSON.stringify(traza), ms]);
      avisar({ tipo: 'turno', id });
    },
    async turnos(limite = 30): Promise<{ id: number; conversacion: string; en: Date; entrante: string | null; respuesta: string | null; traza: Record<string, unknown>; ms: number | null }[]> {
      const { rows } = await base.query('SELECT id, conversacion, en, entrante, respuesta, traza, ms FROM turnos ORDER BY id DESC LIMIT $1', [limite]);
      return rows;
    },
    async contadores(): Promise<{ conversaciones: number; turnos: number }> {
      const { rows } = await base.query<{ c: number; t: number }>('SELECT count(DISTINCT conversacion)::int AS c, count(*)::int AS t FROM turnos');
      return { conversaciones: rows[0]?.c ?? 0, turnos: rows[0]?.t ?? 0 };
    },

    async crearPlan(p: { contactoId: number; funcion: string; argumentos: Record<string, unknown>; resumen: string }): Promise<Plan> {
      const hash = hashDePlan(p.funcion, p.argumentos, p.contactoId);
      const { rows } = await base.query<{ id: string; creado_en: Date }>(
        'INSERT INTO planes (contacto_id, funcion, argumentos, resumen, hash) VALUES ($1, $2, $3, $4, $5) RETURNING id, creado_en',
        [p.contactoId, p.funcion, JSON.stringify(p.argumentos), p.resumen, hash],
      );
      const r = rows[0];
      if (!r) throw new Error('no se pudo congelar el plan');
      return { id: r.id, ...p, hash, estado: 'pendiente', creadoEn: r.creado_en };
    },
    async plan(id: string): Promise<Plan | null> {
      if (!/^[0-9a-f-]{36}$/.test(id)) return null;
      const { rows } = await base.query<{
        id: string;
        contacto_id: number;
        funcion: string;
        argumentos: Record<string, unknown>;
        resumen: string;
        hash: string;
        estado: string;
        creado_en: Date;
      }>('SELECT * FROM planes WHERE id = $1', [id]);
      const r = rows[0];
      return r
        ? { id: r.id, contactoId: r.contacto_id, funcion: r.funcion, argumentos: r.argumentos, resumen: r.resumen, hash: r.hash, estado: r.estado, creadoEn: r.creado_en }
        : null;
    },
    /** Solo resuelve un plan pendiente: dos toques al mismo botón no ejecutan dos veces. */
    async resolverPlan(id: string, estado: 'aceptado' | 'rechazado' | 'vencido' | 'invalido', recibo?: object): Promise<boolean> {
      const r = await base.query(
        `UPDATE planes SET estado = $2, recibo = $3, resuelto_en = now() WHERE id = $1 AND estado = 'pendiente'`,
        [id, estado, recibo ? JSON.stringify(recibo) : null],
      );
      return r.rowCount === 1;
    },

    async guardarRecibo(id: string, recibo: object): Promise<void> {
      await base.query('UPDATE planes SET recibo = $2 WHERE id = $1', [id, JSON.stringify(recibo)]);
    },

    async alBandeja(i: {
      tipo: 'escritura' | 'difusion';
      funcion: string;
      contactoId?: number | null;
      argumentos?: Record<string, unknown>;
      borrador: string;
      datos?: Record<string, unknown>;
    }): Promise<number> {
      const { rows } = await base.query<{ id: number }>(
        `INSERT INTO bandeja (tipo, funcion, contacto_id, argumentos, borrador, datos) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [i.tipo, i.funcion, i.contactoId ?? null, JSON.stringify(i.argumentos ?? {}), i.borrador, JSON.stringify(i.datos ?? {})],
      );
      avisar({ tipo: 'bandeja' });
      return rows[0]?.id ?? 0;
    },
    async bandeja(estado: 'pendiente' | 'todas' = 'pendiente'): Promise<ItemBandeja[]> {
      const { rows } = await base.query(
        `SELECT id, tipo, funcion, contacto_id, argumentos, borrador, datos, estado, creado_en FROM bandeja
          ${estado === 'pendiente' ? `WHERE estado = 'pendiente'` : ''} ORDER BY id DESC LIMIT 100`,
      );
      return rows.map((r) => ({
        id: r.id,
        tipo: r.tipo,
        funcion: r.funcion,
        contactoId: r.contacto_id,
        argumentos: r.argumentos,
        borrador: r.borrador,
        datos: r.datos,
        estado: r.estado,
        creadoEn: r.creado_en,
      }));
    },
    async hayPendienteDeDifusion(clave: string): Promise<boolean> {
      const r = await base.query(`SELECT 1 FROM bandeja WHERE tipo = 'difusion' AND estado = 'pendiente' AND datos->>'clave' = $1`, [clave]);
      return (r.rowCount ?? 0) > 0;
    },
    /** Solo resuelve un ítem pendiente: dos clics no ejecutan dos veces. */
    async resolverBandeja(id: number, estado: 'aprobada' | 'editada' | 'rechazada', textoFinal: string | null): Promise<ItemBandeja | null> {
      const { rows } = await base.query(
        `UPDATE bandeja SET estado = $2, texto_final = $3, resuelto_en = now() WHERE id = $1 AND estado = 'pendiente'
         RETURNING id, tipo, funcion, contacto_id, argumentos, borrador, datos, estado, creado_en`,
        [id, estado, textoFinal],
      );
      const r = rows[0];
      avisar({ tipo: 'bandeja' });
      return r
        ? { id: r.id, tipo: r.tipo, funcion: r.funcion, contactoId: r.contacto_id, argumentos: r.argumentos, borrador: r.borrador, datos: r.datos, estado: r.estado, creadoEn: r.creado_en }
        : null;
    },

    /** T-15: después del evento se borran los contactos de los planes y de la bandeja (la traza no tiene teléfonos). */
    async olvidarContactos(): Promise<void> {
      await base.query('DELETE FROM planes');
      await base.query('UPDATE bandeja SET contacto_id = NULL');
    },
  };
}

export type Registro = ReturnType<typeof crearRegistro>;
