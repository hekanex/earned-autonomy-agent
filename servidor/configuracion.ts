/**
 * La configuración del agente, de las variables de entorno (`.env`, ver `.env.example`). Atiende UNA línea: el sandbox
 * (clave `nx_test_`, sin `PULSECHAT_INSTANCE_ID`) o una instancia (clave `nx_live_` y su id). Lo que llegue al webhook
 * desde cualquier otra línea se ignora: un webhook «de todas las líneas» del tenant recibe también las líneas reales.
 */
import { API_PULSECHAT } from '../canal/pulsechat.js';

export interface Configuracion {
  puerto: number;
  baseDeDatos: string;
  /** El nombre del modelo de Gemini, o `falso` (determinista, sin red). */
  modelo: string;
  claveTelefonos: string;
  /** El reloj de la escalera: 14 días en producción; en la demo, 0 (rotulado en la consola). */
  diasMinimos: number;
  consola: { puerto: number; host: string; usuario: string; clave: string };
  /** El número de la línea real, para el QR. En el sandbox sale de la API. */
  numeroDeLaLinea: string;
  pulsechat: {
    clave: string;
    secreto: string;
    api: string;
    /** `sandbox` o el id de la instancia. */
    linea: string;
  };
}

export function leerConfiguracion(env: Readonly<Record<string, string | undefined>>): Configuracion {
  const v = (nombre: string): string => env[nombre]?.trim() ?? '';
  const modelo = v('GEMINI_MODEL') || 'gemini-3.1-flash-lite';
  const obligatorias = ['PULSECHAT_API_KEY', 'PULSECHAT_WEBHOOK_SECRET', 'DATABASE_URL', 'CLAVE_TELEFONOS'];
  if (modelo !== 'falso') obligatorias.unshift('GOOGLE_API_KEY');
  const faltan = obligatorias.filter((n) => !v(n));
  if (faltan.length) throw new Error(`Faltan variables en .env: ${faltan.join(', ')} (ver .env.example).`);

  const clave = v('PULSECHAT_API_KEY');
  const instancia = v('PULSECHAT_INSTANCE_ID');
  if (!instancia && !clave.startsWith('nx_test_')) {
    throw new Error('Sin PULSECHAT_INSTANCE_ID el agente atiende el sandbox, y el sandbox pide una clave nx_test_.');
  }
  if (instancia && !clave.startsWith('nx_live_')) {
    throw new Error('Con PULSECHAT_INSTANCE_ID el agente atiende esa línea, y una línea real pide una clave nx_live_.');
  }
  const numero = (nombre: string, porDefecto: number, max = 65_535): number => {
    const n = Number(v(nombre) || porDefecto);
    if (!Number.isInteger(n) || n < 0 || n > max) throw new Error(`${nombre} inválido.`);
    return n;
  };

  return {
    puerto: numero('PORT', 3000),
    baseDeDatos: v('DATABASE_URL'),
    modelo,
    claveTelefonos: v('CLAVE_TELEFONOS'),
    diasMinimos: numero('RELOJ_DEMO_DIAS', 14, 365),
    consola: {
      puerto: numero('CONSOLA_PUERTO', 3001),
      host: v('CONSOLA_HOST') || '127.0.0.1',
      usuario: v('OPERADOR_USUARIO'),
      clave: v('OPERADOR_CLAVE'),
    },
    numeroDeLaLinea: v('LINEA_NUMERO').replace(/\D/g, ''),
    pulsechat: {
      clave,
      secreto: v('PULSECHAT_WEBHOOK_SECRET'),
      api: v('PULSECHAT_API_BASE') || API_PULSECHAT,
      linea: instancia || 'sandbox',
    },
  };
}
