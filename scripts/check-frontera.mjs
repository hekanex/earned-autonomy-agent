// La frontera del repo (README, «Arquitectura»): el agente no conoce el negocio. `agente/`, `canal/`, `base/` y `consola/`
// nunca importan `herramientas/` (el contrato de este negocio) ni `dominio/` (su implementación): se los pasa el arranque
// (`servidor/principal.ts`) con las formas de `agente/contrato.ts`. Tampoco los importa la prueba del segundo negocio
// (`compuerta/otro-negocio.test.ts`), que corre el mismo agente con un negocio de juguete.
// Falla (exit 1) si alguno los importa.   node scripts/check-frontera.mjs
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROHIBIDAS = ['herramientas', 'dominio'].map((d) => join(raiz, d));
const VIGILADOS = ['agente', 'canal', 'base', 'consola', 'compuerta/otro-negocio.test.ts'].map((d) => join(raiz, d));

function archivos(ruta) {
  if (!existsSync(ruta)) return [];
  if (!statSync(ruta).isDirectory()) return [ruta];
  return readdirSync(ruta).flatMap((n) => {
    const p = join(ruta, n);
    return statSync(p).isDirectory() ? archivos(p) : /\.(ts|mts|js|mjs)$/.test(n) ? [p] : [];
  });
}

const importRe = /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;
const revisados = VIGILADOS.flatMap(archivos);
const violaciones = [];
for (const f of revisados) {
  const texto = readFileSync(f, 'utf8');
  for (const m of texto.matchAll(importRe)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (!spec || !spec.startsWith('.')) continue;
    const destino = resolve(dirname(f), spec);
    if (PROHIBIDAS.some((p) => destino === p || destino.startsWith(p + sep))) violaciones.push(`${relative(raiz, f)} importa ${spec}`);
  }
}

if (violaciones.length) {
  console.error('La frontera se rompió: el agente no puede importar herramientas/ ni dominio/ (le llegan al arrancar, ver agente/contrato.ts).');
  for (const v of violaciones) console.error('  ' + v);
  process.exit(1);
}
console.log(`frontera OK: ${revisados.length} archivos de agente/, canal/, base/ y consola/ sin importar herramientas/ ni dominio/`);
