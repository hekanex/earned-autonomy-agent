/**
 * Las herramientas que ve el modelo, resueltas en cada llamada.
 *
 * ADK pide las herramientas de un toolset cada vez que arma una llamada al modelo (`getTools(context)`), así que filtrar
 * acá es filtrar por turno. El permiso lo calcula el harness (`permisos.ts`) y lo pasa en el estado de la sesión con
 * `runner.runAsync({ stateDelta: { [CLAVE_PERMITIDAS]: [...] } })`. Sin permiso explícito no se ofrece ninguna: si alguien
 * olvida calcularlo, el agente queda sin herramientas, no con todas.
 */
import { BaseToolset, type BaseTool, type ReadonlyContext } from '@google/adk';

export const CLAVE_PERMITIDAS = 'temp:herramientas_permitidas';

export class HerramientasPorTurno extends BaseToolset {
  constructor(private readonly todas: readonly BaseTool[]) {
    super();
  }

  async getTools(context?: ReadonlyContext): Promise<BaseTool[]> {
    const permitidas = context?.state.get<unknown>(CLAVE_PERMITIDAS);
    if (!Array.isArray(permitidas)) return [];
    return this.todas.filter((t) => permitidas.includes(t.name));
  }

  async close(): Promise<void> {}
}
