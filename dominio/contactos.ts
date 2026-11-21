/**
 * Contactos y suscripciones. El teléfono se guarda cifrado con AES-256-GCM y se busca por un HMAC-SHA256: sin la clave
 * (`CLAVE_TELEFONOS`), la base no revela ningún número. Después del evento se borra todo (`npm run borrar-telefonos`).
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { Base } from '../base/postgres.js';
import type { Lugar } from '../herramientas/consultar-focos.js';

/** La clave sale de `CLAVE_TELEFONOS`: 32 bytes en base64 (`openssl rand -base64 32`). */
export function leerClave(base64: string): Buffer {
  const clave = Buffer.from(base64, 'base64');
  if (clave.length !== 32) throw new Error('CLAVE_TELEFONOS tiene que ser de 32 bytes en base64 (openssl rand -base64 32).');
  return clave;
}

export function cifrar(texto: string, clave: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', clave, iv);
  const cuerpo = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), cuerpo].map((b) => b.toString('base64')).join('.');
}

export function descifrar(guardado: string, clave: Buffer): string {
  const [iv, etiqueta, cuerpo] = guardado.split('.').map((p) => Buffer.from(p, 'base64'));
  if (!iv || !etiqueta || !cuerpo) throw new Error('teléfono cifrado ilegible');
  const d = createDecipheriv('aes-256-gcm', clave, iv);
  d.setAuthTag(etiqueta);
  return Buffer.concat([d.update(cuerpo), d.final()]).toString('utf8');
}

export interface Contactos {
  registrar(telefono: string, nombre: string | null): Promise<{ id: number; nuevo: boolean }>;
  telefono(id: number): Promise<string | null>;
  borrar(id: number): Promise<void>;
  estaSuscripto(id: number, lugar: Required<Lugar>): Promise<boolean>;
  suscribir(id: number, lugar: Required<Lugar>): Promise<void>;
  darDeBaja(id: number, lugar: Required<Lugar>): Promise<void>;
  /** Los provincias con al menos un suscriptor, y cuántos tiene cada una. */
  provinciasConSuscriptores(): Promise<(Required<Lugar> & { suscriptores: number })[]>;
  /** Los teléfonos de los suscriptores de una provincia. */
  suscriptores(lugar: Required<Lugar>): Promise<{ id: number; telefono: string }[]>;
}

export function crearContactos(base: Base, clave: Buffer): Contactos {
  const hash = (telefono: string): string => createHmac('sha256', clave).update(telefono).digest('hex');
  return {
    async registrar(telefono, nombre) {
      const h = hash(telefono);
      const nuevo = await base.query<{ id: number }>(
        'INSERT INTO contactos (hash, telefono_cifrado, nombre) VALUES ($1, $2, $3) ON CONFLICT (hash) DO NOTHING RETURNING id',
        [h, cifrar(telefono, clave), nombre],
      );
      const id = nuevo.rows[0]?.id;
      if (id !== undefined) return { id, nuevo: true };
      const { rows } = await base.query<{ id: number }>('SELECT id FROM contactos WHERE hash = $1', [h]);
      if (!rows[0]) throw new Error('el contacto se borró mientras se registraba');
      return { id: rows[0].id, nuevo: false };
    },
    async telefono(id) {
      const { rows } = await base.query<{ t: string }>('SELECT telefono_cifrado AS t FROM contactos WHERE id = $1', [id]);
      return rows[0] ? descifrar(rows[0].t, clave) : null;
    },
    async borrar(id) {
      await base.query('DELETE FROM contactos WHERE id = $1', [id]); // las suscripciones caen en cascada
    },
    async estaSuscripto(id, l) {
      const r = await base.query('SELECT 1 FROM suscripciones WHERE contacto_id = $1 AND departamento = $2 AND provincia = $3', [
        id,
        l.departamento,
        l.provincia,
      ]);
      return (r.rowCount ?? 0) > 0;
    },
    async suscribir(id, l) {
      await base.query('INSERT INTO suscripciones (contacto_id, departamento, provincia) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [
        id,
        l.departamento,
        l.provincia,
      ]);
    },
    async darDeBaja(id, l) {
      await base.query('DELETE FROM suscripciones WHERE contacto_id = $1 AND departamento = $2 AND provincia = $3', [
        id,
        l.departamento,
        l.provincia,
      ]);
    },
    async provinciasConSuscriptores() {
      const { rows } = await base.query<{ departamento: string; provincia: string; n: number }>(
        `SELECT departamento, provincia, count(*)::int AS n FROM suscripciones GROUP BY 1, 2 ORDER BY n DESC, provincia`,
      );
      return rows.map((r) => ({ departamento: r.departamento, provincia: r.provincia, suscriptores: r.n }));
    },
    async suscriptores(l) {
      const { rows } = await base.query<{ id: number; t: string }>(
        `SELECT c.id, c.telefono_cifrado AS t FROM suscripciones s JOIN contactos c ON c.id = s.contacto_id
          WHERE s.departamento = $1 AND s.provincia = $2 ORDER BY c.id`,
        [l.departamento, l.provincia],
      );
      return rows.map((r) => ({ id: r.id, telefono: descifrar(r.t, clave) }));
    },
  };
}
