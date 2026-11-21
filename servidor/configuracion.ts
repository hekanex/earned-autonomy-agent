/**
 * La configuración del agente, de las variables de entorno (`.env`, ver `.env.example`). Atiende UNA línea: el sandbox
 * (clave `nx_test_`, sin `PULSECHAT_INSTANCE_ID`) o una instancia (clave `nx_live_` y su id). Lo que llegue al webhook
 * desde cualquier otra línea se ignora: un webhook «de todas las líneas» del tenant recibe también las líneas reales.
 */
import { API_PULSECHAT } from '../canal/pulsechat.js';

export interface Configuracion {
  puerto: number;
  baseDeDatos: string;
  modelo: string;
  pulsechat: {
    clave: string;
    secreto: string;
    api: string;
    /** `sandbox` o el id de la instancia. */
    linea: string;
  };
}

const OBLIGATORIAS = ['GOOGLE_API_KEY', 'PULSECHAT_API_KEY', 'PULSECHAT_WEBHOOK_SECRET', 'DATABASE_URL'] as const;

export function leerConfiguracion(env: Readonly<Record<string, string | undefined>>): Configuracion {
  const v = (nombre: string): string => env[nombre]?.trim() ?? '';
  const faltan = OBLIGATORIAS.filter((n) => !v(n));
  if (faltan.length) throw new Error(`Faltan variables en .env: ${faltan.join(', ')} (ver .env.example).`);

  const clave = v('PULSECHAT_API_KEY');
  const instancia = v('PULSECHAT_INSTANCE_ID');
  if (!instancia && !clave.startsWith('nx_test_')) {
    throw new Error('Sin PULSECHAT_INSTANCE_ID el agente atiende el sandbox, y el sandbox pide una clave nx_test_.');
  }
  if (instancia && !clave.startsWith('nx_live_')) {
    throw new Error('Con PULSECHAT_INSTANCE_ID el agente atiende esa línea, y una línea real pide una clave nx_live_.');
  }
  const puerto = Number(v('PORT') || 3000);
  if (!Number.isInteger(puerto) || puerto <= 0 || puerto > 65_535) throw new Error('PORT inválido.');

  return {
    puerto,
    baseDeDatos: v('DATABASE_URL'),
    modelo: v('GEMINI_MODEL') || 'gemini-3.1-flash-lite',
    pulsechat: {
      clave,
      secreto: v('PULSECHAT_WEBHOOK_SECRET'),
      api: v('PULSECHAT_API_BASE') || API_PULSECHAT,
      linea: instancia || 'sandbox',
    },
  };
}
