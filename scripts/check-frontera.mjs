// La frontera del repo (README, «Arquitectura»): `agente/` nunca importa `dominio/`. El agente ve el negocio solo por `herramientas/`.
// Falla (exit 1) si algún archivo de agente/ importa algo de dominio/.   node scripts/check-frontera.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const agente = join(raiz, 'agente');
const dominio = join(raiz, 'dominio');

function archivos(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? archivos(p) : /\.(ts|mts|js|mjs)$/.test(n) ? [p] : [];
  });
}

const importRe = /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;
const violaciones = [];
for (const f of archivos(agente)) {
  const texto = readFileSync(f, 'utf8');
  for (const m of texto.matchAll(importRe)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (!spec || !spec.startsWith('.')) continue;
    const destino = resolve(dirname(f), spec);
    if (destino === dominio || destino.startsWith(dominio + sep)) violaciones.push(`${relative(raiz, f)} importa ${spec}`);
  }
}

if (violaciones.length) {
  console.error('La frontera se rompió: agente/ no puede importar dominio/ (usá herramientas/).');
  for (const v of violaciones) console.error('  ' + v);
  process.exit(1);
}
console.log(`frontera OK: ${archivos(agente).length} archivos de agente/ sin importar dominio/`);
