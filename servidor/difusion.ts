/**
 * La difusión: el negocio arma los borradores (por ejemplo, un aviso para los clientes interesados en un tema) y quedan en
 * la bandeja; cuando el operador aprueba uno, sale a sus destinatarios por la línea del agente.
 */
import type { Argumentos, Difusion } from '../agente/contrato.js';
import type { Registro } from '../agente/registro.js';
import type { ClientePulseChat } from '../canal/pulsechat.js';

export function crearDifusion(d: {
  difusion: Difusion;
  registro: Pick<Registro, 'alBandeja' | 'hayPendienteDeDifusion'>;
  pulsechat: ClientePulseChat;
  linea: string;
  registrar: (l: string) => void;
}) {
  return {
    /** Pone en la bandeja los borradores nuevos (uno pendiente por clave). Devuelve cuántos quedaron. */
    async redactar(): Promise<number> {
      let nuevos = 0;
      for (const b of await d.difusion.redactar()) {
        if (await d.registro.hayPendienteDeDifusion(b.clave)) continue;
        await d.registro.alBandeja({
          tipo: 'difusion',
          funcion: b.funcion,
          borrador: b.texto,
          datos: { ...b.datos, clave: b.clave, envio: b.envio, destinatarios: b.destinatarios },
        });
        nuevos++;
      }
      if (nuevos) d.registrar(`difusión: ${nuevos} borrador(es) nuevos en la bandeja`);
      return nuevos;
    },

    /** Manda una difusión aprobada a sus destinatarios. */
    async difundir(funcion: string, datos: Argumentos, texto: string): Promise<{ destinatarios: number; enviados: number }> {
      const destinatarios = await d.difusion.destinatarios(funcion, datos);
      let enviados = 0;
      // De a 5 a la vez: no saturar la API ni la línea.
      for (let i = 0; i < destinatarios.length; i += 5) {
        const lote = destinatarios.slice(i, i + 5);
        const r = await Promise.allSettled(
          lote.map((s) => d.pulsechat.enviar(d.linea, s.telefono, { type: 'text', text: texto }, `difusion:${String(datos.envio ?? datos.clave)}:${s.id}`)),
        );
        enviados += r.filter((x) => x.status === 'fulfilled').length;
      }
      const resultado = { destinatarios: destinatarios.length, enviados };
      await d.difusion.registrar(funcion, datos, texto, resultado);
      d.registrar(`difusión ${funcion}: ${enviados} de ${destinatarios.length} enviados`);
      return resultado;
    },
  };
}
