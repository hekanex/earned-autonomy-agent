/**
 * La difusión (F-4): al cargar el archivo del día se arma un borrador de alerta por provincia con suscriptores y
 * detecciones nuevas, y queda en la bandeja. Cuando el operador lo aprueba, sale a todos los suscriptores de esa
 * provincia por la línea del agente.
 */
import type { Registro } from '../agente/registro.js';
import type { Base } from '../base/postgres.js';
import type { ClientePulseChat } from '../canal/pulsechat.js';
import type { Contactos } from '../dominio/contactos.js';
import { fechasCargadas } from '../dominio/focos.js';
import { borradoresDeAlerta, registrarDifusion } from '../dominio/negocio.js';
import type { Lugar } from '../herramientas/consultar-focos.js';

export function crearAlertas(d: {
  base: Base;
  contactos: Contactos;
  registro: Pick<Registro, 'alBandeja' | 'hayPendienteDeDifusion'>;
  pulsechat: ClientePulseChat;
  linea: string;
  registrar: (l: string) => void;
}) {
  return {
    /** Arma los borradores del último día cargado. Devuelve cuántos nuevos quedaron en la bandeja. */
    async redactar(): Promise<number> {
      const fecha = (await fechasCargadas(d.base))[0];
      if (!fecha) return 0;
      let nuevos = 0;
      for (const b of await borradoresDeAlerta(d.base, d.contactos, fecha)) {
        const clave = `${b.lugar.departamento}|${b.lugar.provincia}|${b.fecha}`;
        if (await d.registro.hayPendienteDeDifusion(clave)) continue;
        await d.registro.alBandeja({
          tipo: 'difusion',
          funcion: 'difundir_alerta',
          borrador: b.texto,
          datos: { clave, lugar: b.lugar, fecha: b.fecha, detecciones: b.detecciones, suscriptores: b.suscriptores },
        });
        nuevos++;
      }
      if (nuevos) d.registrar(`alertas: ${nuevos} borrador(es) nuevos en la bandeja`);
      return nuevos;
    },

    /** Manda una alerta aprobada a los suscriptores de su provincia. */
    async difundir(datos: Record<string, unknown>, texto: string): Promise<{ destinatarios: number; enviados: number }> {
      const lugar = datos.lugar as Required<Lugar>;
      const fecha = String(datos.fecha);
      const detecciones = Number(datos.detecciones);
      const suscriptores = await d.contactos.suscriptores(lugar);
      let enviados = 0;
      // De a 5 a la vez: no saturar la API ni la línea.
      for (let i = 0; i < suscriptores.length; i += 5) {
        const lote = suscriptores.slice(i, i + 5);
        const r = await Promise.allSettled(
          lote.map((s) =>
            d.pulsechat.enviar(d.linea, s.telefono, { type: 'text', text: texto }, `difusion:${String(datos.clave)}:${detecciones}:${s.id}`),
          ),
        );
        enviados += r.filter((x) => x.status === 'fulfilled').length;
      }
      await registrarDifusion(d.base, { lugar, fecha, detecciones, texto, destinatarios: suscriptores.length, enviados });
      d.registrar(`alertas: difusión de ${lugar.provincia} a ${enviados} de ${suscriptores.length}`);
      return { destinatarios: suscriptores.length, enviados };
    },
  };
}
