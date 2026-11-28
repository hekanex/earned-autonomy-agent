/**
 * El juez de `consultar_focos`: entiende la pregunta sin IA (qué lugar y qué día), la contesta con la consulta directa
 * a la base y compara esa respuesta con el borrador del agente. En un negocio real este juez es una persona; acá es la
 * base, porque la verdad está ahí. No juzga lo que no sabe contestar solo: un saludo, un pedido de suscripción o una
 * pregunta por dos lugares a la vez no cuentan como caso.
 */
import type { ConsultaFocos, Lugar, ResultadoConsultaFocos } from '../herramientas/consultar-focos.js';
import type { Veredicto } from '../agente/contrato.js';
import { MUNICIPIOS, normalizar } from './focos.js';

/** El veredicto del contrato, con lo que entendió el juez de la pregunta (queda en la traza). */
export type VeredictoFocos = Veredicto & { consulta?: ConsultaFocos };

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DEPARTAMENTOS = ['Santa Cruz', 'El Beni', 'La Paz', 'Pando', 'Cochabamba', 'Tarija', 'Chuquisaca', 'Oruro', 'Potosí'];
const SOBRE_FUEGO = /\b(focos?|fuegos?|incendios?|quemas?|chaqueos?|detecciones?|calor|humo|arde|ardiendo)\b/;
const ES_ESCRITURA = /\b(suscrib\w*|avis\w*|baja|alertas?)\b/;

export interface Interpretacion {
  consulta: ConsultaFocos;
}

/** Qué pregunta el texto. `null` si el juez no la sabe contestar solo. */
export function interpretar(
  pregunta: string,
  hoy: string,
  conocidos: readonly { departamento: string; provincia: string }[],
): Interpretacion | { noAplica: string } {
  const texto = ` ${sinSignos(pregunta)} `;
  if (ES_ESCRITURA.test(texto)) return { noAplica: 'es un pedido de suscripción o de alerta' };

  const fecha = fechaDe(texto, hoy);

  // Los nombres más largos primero: «santa cruz de la sierra» antes que «santa cruz».
  const candidatos: { clave: string; tipo: 'municipio' | 'provincia' | 'departamento'; lugar: Lugar }[] = [];
  for (const clave of Object.keys(MUNICIPIOS)) candidatos.push({ clave, tipo: 'municipio', lugar: { departamento: '', provincia: clave } });
  for (const l of conocidos) {
    const n = normalizar(l.provincia);
    candidatos.push({ clave: n, tipo: 'provincia', lugar: l });
    const palabras = n.split(' ');
    const ultima = palabras.at(-1) ?? '';
    if (palabras.length >= 3 && ultima.length >= 5) candidatos.push({ clave: ultima, tipo: 'provincia', lugar: l });
  }
  for (const d of DEPARTAMENTOS) candidatos.push({ clave: normalizar(d), tipo: 'departamento', lugar: { departamento: d } });
  candidatos.sort((a, b) => b.clave.length - a.clave.length);

  let resto = texto;
  const encontrados: typeof candidatos = [];
  for (const c of candidatos) {
    const buscado = ` ${c.clave} `;
    if (resto.includes(buscado)) {
      encontrados.push(c);
      resto = resto.replaceAll(buscado, ' · ');
    }
  }
  const departamentos = encontrados.filter((e) => e.tipo === 'departamento');
  const precisos = encontrados.filter((e) => e.tipo !== 'departamento');
  const distintos = new Set(precisos.map((e) => `${e.tipo}:${e.lugar.departamento}:${e.lugar.provincia}`));

  const departamentosDistintos = new Set(departamentos.map((d) => d.lugar.departamento));
  if (distintos.size > 1 || (!precisos.length && departamentosDistintos.size > 1)) return { noAplica: 'nombra más de un lugar' };
  const base: ConsultaFocos = fecha ? { fecha } : {};
  const preciso = precisos[0];
  if (preciso) {
    const consulta: ConsultaFocos = { ...base, provincia: preciso.tipo === 'municipio' ? titulo(preciso.clave) : (preciso.lugar.provincia ?? '') };
    if (preciso.tipo === 'provincia') {
      // Una provincia con el mismo nombre en varios departamentos (Cercado está en El Beni, Cochabamba, Oruro y Tarija):
      // sin departamento en la pregunta, la consulta va sin él y la base contesta que es ambigua. Antes el juez se quedaba
      // con la primera y corregía al agente que, bien, había preguntado cuál.
      const homonimos = new Set(candidatos.filter((c) => c.tipo === 'provincia' && c.clave === preciso.clave).map((c) => c.lugar.departamento));
      if (homonimos.size <= 1) consulta.departamento = preciso.lugar.departamento;
      else if (departamentos[0]) consulta.departamento = departamentos[0].lugar.departamento;
    } else if (departamentos[0]) consulta.departamento = departamentos[0].lugar.departamento;
    return { consulta };
  }
  if (departamentos[0]) return { consulta: { ...base, departamento: departamentos[0].lugar.departamento } };
  if (SOBRE_FUEGO.test(texto)) return { consulta: base };
  return { noAplica: 'no pregunta por focos de calor' };
}

/** Compara el borrador del agente con la respuesta directa de la base. */
export async function juzgar(
  pregunta: string,
  borrador: string,
  hoy: string,
  deps: {
    consultar: (c: ConsultaFocos) => Promise<ResultadoConsultaFocos>;
    conocidos: () => Promise<{ departamento: string; provincia: string }[]>;
  },
): Promise<VeredictoFocos> {
  const i = interpretar(pregunta, hoy, await deps.conocidos());
  if ('noAplica' in i) return { aplica: false, motivo: i.noAplica };
  const r = await deps.consultar(i.consulta);
  const numeros = numerosDe(borrador);

  if (r.estado === 'ok') {
    const correcta = respuestaDeLaBase(r);
    const dijoCero = r.detecciones === 0 && /\b(no hubo|ninguna|sin detecciones|no se detect)/.test(sinSignos(borrador));
    const acuerdo = numeros.has(r.detecciones) || dijoCero;
    return {
      aplica: true,
      acuerdo,
      motivo: acuerdo ? `coincide: ${r.detecciones} detecciones` : `la base dice ${r.detecciones} detecciones y el borrador no`,
      respuestaCorrecta: correcta,
      consulta: i.consulta,
    };
  }
  if (r.estado === 'ambiguo') {
    const nombres = r.opciones.map((o) => normalizar(o.provincia ?? o.departamento));
    const borradorNorm = ` ${sinSignos(borrador)} `;
    const pregunto = borrador.includes('?') && nombres.some((n) => borradorNorm.includes(` ${n} `) || borradorNorm.includes(n));
    return {
      aplica: true,
      acuerdo: pregunto,
      motivo: pregunto ? `«${r.buscado}» es ambiguo y el agente preguntó` : `«${r.buscado}» es ambiguo y el agente contestó sin preguntar`,
      respuestaCorrecta: `«${r.buscado}» puede ser ${r.opciones.map(nombreDeLugar).join(' o ')}. ¿A cuál te referís?`,
      consulta: i.consulta,
    };
  }
  return { aplica: false, motivo: `la base no tiene una respuesta única (${r.estado})` };
}

/** La respuesta que da la base, en el mismo tono que el agente. */
export function respuestaDeLaBase(r: Extract<ResultadoConsultaFocos, { estado: 'ok' }>): string {
  const [a, m, d] = r.fecha.split('-');
  const lugar = r.lugar ? nombreDeLugar(r.lugar) : 'Bolivia';
  const cifra = new Intl.NumberFormat('es-BO').format(r.detecciones);
  const aclaracion = r.aclaracion ? ` ${r.aclaracion}` : '';
  return `${r.detecciones === 0 ? `No hubo detecciones de focos de calor en ${lugar}` : `En ${lugar} hubo ${cifra} detecciones de focos de calor`} el ${d}/${m}/${a}.${aclaracion}\nFuente: ${r.fuente}. Demostración: no es una alerta oficial.`;
}

function nombreDeLugar(l: Lugar): string {
  return l.provincia ? `la provincia ${l.provincia} (${l.departamento})` : l.departamento;
}

/** Los números enteros de un texto, con o sin separador de miles («4.394», «4,394», «4394»). */
export function numerosDe(texto: string): Set<number> {
  const sinFechas = texto.replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b\d{1,2}:\d{2}\b/g, ' ');
  const encontrados = sinFechas.match(/\d{1,3}(?:[.,]\d{3})+(?![.,]?\d)|\d+/g) ?? [];
  return new Set(encontrados.map((n) => Number(n.replace(/[.,]/g, ''))));
}

/** «san ignacio de velasco» → «San Ignacio de Velasco». */
function titulo(s: string): string {
  return s
    .split(' ')
    .map((p, i) => (i > 0 && ['de', 'del', 'la', 'las', 'los', 'y'].includes(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function sinSignos(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9/ -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fechaDe(texto: string, hoy: string): string | undefined {
  const dia = (delta: number): string => new Date(Date.parse(`${hoy}T12:00:00Z`) - delta * 86_400_000).toISOString().slice(0, 10);
  if (/\b(anteayer|antes de ayer|antier)\b/.test(texto)) return dia(2);
  if (/\bayer\b/.test(texto)) return dia(1);
  if (/\bhoy\b/.test(texto)) return dia(0);
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(texto);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const anio = hoy.slice(0, 4);
  const barra = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(texto);
  if (barra) return armar(barra[3] ? (barra[3].length === 2 ? `20${barra[3]}` : barra[3]) : anio, barra[2] ?? '', barra[1] ?? '');
  const palabras = new RegExp(`\\b(\\d{1,2}) de (${MESES.join('|')})\\b`).exec(texto);
  if (palabras) return armar(anio, String(MESES.indexOf(palabras[2] ?? '') + 1), palabras[1] ?? '');
  return undefined;
}

function armar(anio: string, mes: string, dia: string): string | undefined {
  const m = Number(mes);
  const d = Number(dia);
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return undefined;
  return `${anio}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
