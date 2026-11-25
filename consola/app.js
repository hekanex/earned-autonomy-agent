// La consola: lee el estado por la API y se actualiza en vivo por SSE. Sin dependencias.
const proyector = new URLSearchParams(location.search).has('proyector');
if (proyector) document.body.classList.add('proyector');

const $ = (s) => document.querySelector(s);
const nombresNivel = { sugerir: 'sugerir', confirmar: 'confirmar', ejecutar_solo: 'ejecutar solo' };
const nombresClase = {
  lectura: 'lectura',
  escritura_reversible: 'escritura reversible',
  escritura_publica: 'escritura pública',
  irreversible: 'irreversible',
  plata_y_fiscal: 'plata y fiscal',
};
const pct = (x) => `${Math.round(x * 100)} %`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Rutas absolutas desde el origen: si alguien abrió la consola con usuario y clave en la URL, el navegador no acepta
// rutas relativas en fetch.
async function api(ruta, cuerpo) {
  const r = await fetch(location.origin + ruta, cuerpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.motivo || j.error || `error ${r.status}`);
  return j;
}

function avisar(texto) {
  const a = $('#aviso');
  a.textContent = texto;
  a.classList.add('visible');
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => a.classList.remove('visible'), 4000);
}

// Pestañas
document.querySelectorAll('nav [data-vista]').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('nav [data-vista]').forEach((x) => x.classList.toggle('activa', x === b));
    document.querySelectorAll('.vista').forEach((v) => v.classList.toggle('activa', v.id === b.dataset.vista));
  }),
);

// Pánico
document.querySelectorAll('[data-panico]').forEach((b) =>
  b.addEventListener('click', async () => {
    const modo = b.dataset.panico;
    // Apagar pide un segundo toque en el mismo botón (no un cuadro del navegador: algunos navegadores no lo muestran).
    if (modo === 'apagado' && b.dataset.armado !== 'si') {
      b.dataset.armado = 'si';
      const texto = b.textContent;
      b.textContent = '¿Seguro? Tocá de nuevo';
      b.classList.add('peligro');
      setTimeout(() => {
        b.dataset.armado = '';
        b.textContent = texto;
        b.classList.remove('peligro');
      }, 4000);
      return;
    }
    b.dataset.armado = '';
    await api('/api/panico', { modo }).then(() => avisar(`Pánico: ${modo}`), (e) => avisar(e.message));
    cargarEstado();
  }),
);

$('#redactar').addEventListener('click', async () => {
  const r = await api('/api/difusion/redactar', {}).catch((e) => avisar(e.message));
  if (r) avisar(r.borradores ? `${r.borradores} borrador(es) nuevos en la bandeja` : 'No hay nada nuevo para redactar');
  cargarBandeja();
});

function barra(valor, maximo, umbral, clase) {
  const ancho = Math.max(0, Math.min(100, (valor / maximo) * 100));
  const marca = umbral === undefined ? '' : `<div class="umbral" style="left:${Math.min(100, (umbral / maximo) * 100)}%"></div>`;
  return `<div class="barra-fondo"><div class="barra-llena ${clase}" style="width:${ancho}%"></div>${marca}</div>`;
}

function tarjeta(f) {
  const s = f.siguiente;
  const tope = f.clase === 'lectura' ? 0.05 : 0.02;
  const corr = f.ventana.casos ? f.ventana.correcciones / f.ventana.casos : 0;
  const medidas = s
    ? `<div class="medida"><div class="fila"><span>Casos reales</span><span>${f.casos} de ${s.casos}</span></div>${barra(f.casos, s.casos, undefined, f.casos >= s.casos ? 'ok' : '')}</div>
       <div class="medida"><div class="fila"><span>Piso de Wilson</span><span>${pct(f.piso)} · hace falta ${pct(s.piso)}</span></div>${barra(f.piso, 1, s.piso, f.piso >= s.piso ? 'ok' : '')}</div>`
    : '';
  const ventana =
    f.nivel !== 'sugerir'
      ? `<div class="medida"><div class="fila"><span>Correcciones (últimos ${f.ventana.casos})</span><span>${pct(corr)} · baja con más de ${pct(tope)}</span></div>${barra(corr, Math.max(tope * 4, corr), tope, corr > tope ? 'mal' : 'ok')}</div>`
      : '';
  const acciones = [];
  if (f.decision === 'proponer') acciones.push(`<button class="primario" data-subir="${f.funcion}">Aprobar subida a ${nombresNivel[s.nivel]}</button>`);
  if (f.clase === 'escritura_reversible')
    acciones.push(`<button data-reversible="${f.funcion}" data-marca="${!f.marcaReversible}">${f.marcaReversible ? 'Quitar' : 'Marcar'} como reversible</button>`);
  return `<article class="tarjeta" id="f-${f.funcion}">
    <h3>${f.funcion}</h3>
    <div class="clase">${nombresClase[f.clase]}${f.soloOperador ? ' · solo el operador' : ''}</div>
    <div class="nivel ${f.nivel}">${nombresNivel[f.nivel]}</div>
    ${medidas}${ventana}
    <ul class="falta">${f.falta.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    ${f.sinteticos ? `<div class="clase">${f.sinteticos} casos sintéticos (no cuentan)</div>` : ''}
    <div class="acciones solo-operador">${acciones.join('')}</div>
  </article>`;
}

let nivelesAnteriores = {};
let tieneOperacion = false;
let datosOperacion = null;
let seccionActiva = null;

async function cargarEstado() {
  const e = await api('/api/estado');
  $('#funciones').innerHTML = e.funciones.map(tarjeta).join('');
  for (const f of e.funciones) {
    const antes = nivelesAnteriores[f.funcion];
    if (antes && antes !== f.nivel) {
      const orden = ['sugerir', 'confirmar', 'ejecutar_solo'];
      $(`#f-${f.funcion}`).classList.add(orden.indexOf(f.nivel) > orden.indexOf(antes) ? 'subio' : 'bajo');
    }
    nivelesAnteriores[f.funcion] = f.nivel;
  }
  // Lo que es del negocio: el subtítulo, difusión y pestaña operativa si existe.
  $('#subtitulo').textContent = e.negocio?.subtitulo ?? '';
  $('#redactar').textContent = e.negocio?.redactar ?? '';
  $('#redactar').style.display = e.negocio?.redactar ? '' : 'none';
  const habiaOperacion = tieneOperacion;
  tieneOperacion = Boolean(e.negocio?.operacion);
  $('#titulo-operacion').textContent = e.negocio?.operacion || '4 · Operación';
  $('#tab-operacion').style.display = tieneOperacion ? '' : 'none';
  if (tieneOperacion && !habiaOperacion) cargarOperacion().catch(() => {});
  $('#reloj').textContent = e.diasMinimos === 14 ? 'Reloj real: 14 días' : `Reloj de demo: ${e.diasMinimos} días (el real es 14)`;
  $('#reloj').className = `etiqueta ${e.diasMinimos === 14 ? '' : 'alerta'}`;
  $('#conversaciones').textContent = e.contadores.conversaciones;
  $('#turnos').textContent = e.contadores.turnos;
  $('#qr').innerHTML = e.union?.qr ?? '';
  $('#union-texto').textContent = e.union?.texto ?? '';
  $('#cambios').innerHTML =
    e.cambios.map((c) => `<li><strong>${c.funcion}</strong>: ${nombresNivel[c.de]} → ${nombresNivel[c.a]} (${esc(c.quien)}) — ${esc(c.motivo)}</li>`).join('') ||
    '<li class="vacio">todavía ninguno</li>';
  document.querySelectorAll('[data-panico]').forEach((b) => b.classList.toggle('activa', b.dataset.panico === e.panico));
  document.querySelectorAll('[data-subir]').forEach((b) =>
    b.addEventListener('click', () => api(`/api/funciones/${b.dataset.subir}/aprobar-subida`, {}).then((r) => avisar(r.motivo), (x) => avisar(x.message)).then(cargarEstado)),
  );
  document.querySelectorAll('[data-reversible]').forEach((b) =>
    b.addEventListener('click', () => api(`/api/funciones/${b.dataset.reversible}/marca-reversible`, { marca: b.dataset.marca === 'true' }).then(cargarEstado)),
  );
}

async function cargarBandeja() {
  const items = await api('/api/bandeja');
  $('#pendientes').textContent = items.length || '';
  $('#items').innerHTML =
    items
      .map(
        (i) => `<div class="item" data-id="${i.id}">
      <div class="barra"><strong>${i.tipo === 'difusion' ? 'Difusión' : 'Pedido de un contacto'} · ${i.funcion}</strong>
      <span class="clase">#${i.id} · ${new Date(i.creadoEn).toLocaleTimeString('es-BO')}${i.datos?.destinatarios ? ` · ${i.datos.destinatarios} destinatario(s)` : ''}</span></div>
      ${i.tipo === 'difusion' ? `<textarea>${esc(i.borrador)}</textarea>` : `<p>${esc(i.borrador)}</p>`}
      <div class="acciones"><button class="primario" data-aprobar>Aprobar${i.tipo === 'difusion' ? ' y enviar' : ''}</button><button class="peligro" data-rechazar>Rechazar</button></div>
    </div>`,
      )
      .join('') || '<p class="vacio">No hay nada pendiente.</p>';
  document.querySelectorAll('#items .item').forEach((el) => {
    const id = el.dataset.id;
    el.querySelector('[data-aprobar]').addEventListener('click', () =>
      api(`/api/bandeja/${id}`, { accion: 'aprobar', texto: el.querySelector('textarea')?.value }).then((r) => avisar(r.motivo), (e) => avisar(e.message)).then(refrescar),
    );
    el.querySelector('[data-rechazar]').addEventListener('click', () =>
      api(`/api/bandeja/${id}`, { accion: 'rechazar' }).then((r) => avisar(r.motivo), (e) => avisar(e.message)).then(refrescar),
    );
  });
}

$('#operacion-filtro').addEventListener('input', () => dibujarOperacion());

function dibujarOperacion() {
  if (!datosOperacion) return;
  $('#pendientes-operacion').textContent = datosOperacion.pendientes || '';
  $('#operacion-resumen').innerHTML = (datosOperacion.resumen || [])
    .map(
      (r) => `<article class="tarjeta">
      <div class="clase">${esc(r.rotulo)}</div>
      <div class="valor-grande">${esc(r.valor)}</div>
      ${r.detalle ? `<div class="clase">${esc(r.detalle)}</div>` : ''}
    </article>`,
    )
    .join('');

  const secciones = datosOperacion.secciones || [];
  if (!secciones.some((s) => s.id === seccionActiva)) seccionActiva = secciones[0]?.id ?? null;
  $('#operacion-pestanas').innerHTML = secciones
    .map(
      (s) =>
        `<button data-seccion="${esc(s.id)}" class="${s.id === seccionActiva ? 'activa' : ''}">${esc(s.titulo)} <span class="cuenta">(${s.total})</span>${s.pendientes ? ` <span class="globo">${s.pendientes}</span>` : ''}</button>`,
    )
    .join('');
  document.querySelectorAll('#operacion-pestanas [data-seccion]').forEach((b) =>
    b.addEventListener('click', () => {
      seccionActiva = b.dataset.seccion;
      dibujarOperacion();
    }),
  );

  const seccion = secciones.find((s) => s.id === seccionActiva);
  if (!seccion) {
    $('#operacion-lista').innerHTML = '<p class="vacio">Sin secciones operativas.</p>';
    return;
  }
  const q = ($('#operacion-filtro').value || '').trim().toLowerCase();
  const filtrados = !q
    ? seccion.items || []
    : (seccion.items || []).filter((i) => {
        const texto = [i.titulo, i.subtitulo, i.estado?.texto, i.notas, ...(i.campos || []).map((c) => `${c.rotulo} ${c.valor}`)].filter(Boolean).join(' ').toLowerCase();
        return texto.includes(q);
      });

  $('#operacion-lista').innerHTML =
    filtrados
      .map((i) => {
        const campos = (i.campos || [])
          .map((c) => {
            const valor = c.enlace && /^https?:\/\//i.test(c.enlace) ? `<a href="${esc(c.enlace)}" target="_blank" rel="noopener noreferrer">${esc(c.valor)} ↗</a>` : esc(c.valor);
            return `<div class="campo-valor"><span class="campo-rotulo">${esc(c.rotulo)}</span>${valor}</div>`;
          })
          .join('');
        const acciones = (i.acciones || [])
          .map((a) => `<button class="${a.estilo === 'primario' ? 'primario' : a.estilo === 'peligro' ? 'peligro' : ''}" data-op-accion="${esc(a.id)}">${esc(a.rotulo)}</button>`)
          .join('');
        return `<div class="item" data-op-item="${esc(i.id)}">
          <div class="barra">
            <div>
              <strong>${esc(i.titulo)}</strong>
              ${i.subtitulo ? `<div class="clase">${esc(i.subtitulo)}</div>` : ''}
            </div>
            ${i.estado ? `<span class="ficha ${esc(i.estado.tono)}">${esc(i.estado.texto)}</span>` : ''}
          </div>
          ${campos ? `<div class="campos-grilla">${campos}</div>` : ''}
          ${i.notas ? `<p class="item-notas">${esc(i.notas)}</p>` : ''}
          ${acciones ? `<div class="acciones solo-operador">${acciones}</div>` : ''}
        </div>`;
      })
      .join('') || `<p class="vacio">${q ? 'Sin coincidencias para este filtro.' : esc(seccion.vacio || 'Sin registros.')}</p>`;

  document.querySelectorAll('#operacion-lista [data-op-item]').forEach((el) => {
    const item = el.dataset.opItem;
    el.querySelectorAll('[data-op-accion]').forEach((b) =>
      b.addEventListener('click', () =>
        api('/api/operacion/accion', { seccion: seccion.id, item, accion: b.dataset.opAccion })
          .then((r) => avisar(r.motivo), (e) => avisar(e.message))
          .then(refrescar),
      ),
    );
  });
}

async function cargarOperacion() {
  if (!tieneOperacion) return;
  datosOperacion = await api('/api/operacion');
  dibujarOperacion();
}

function fichas(lista, clase) {
  return (lista || []).map((x) => `<span class="ficha ${clase}">${esc(x)}</span>`).join('') || '<span class="vacio">—</span>';
}

async function cargarTurnos() {
  const turnos = await api('/api/turnos?limite=40');
  const abiertos = new Set([...document.querySelectorAll('.turno[open]')].map((d) => d.dataset.id));
  $('#lista-turnos').innerHTML =
    turnos
      .map((t) => {
        const z = t.traza || {};
        const v = z.veredicto && typeof z.veredicto === 'object' ? z.veredicto : null;
        const juez = v ? (v.aplica ? (v.acuerdo ? '✓ acuerdo' : '✗ corrección') : `no juzgado: ${v.motivo}`) : esc(z.veredicto || '—');
        return `<details class="turno" data-id="${t.id}" ${abiertos.has(String(t.id)) ? 'open' : ''}>
        <summary><span class="cuando">${new Date(t.en).toLocaleTimeString('es-BO')}</span><span>conv ${esc(t.conversacion.slice(0, 6))}</span><strong>${esc(t.entrante)}</strong><span class="clase">${t.ms ?? '?'} ms · ${juez}</span></summary>
        <p><b>Herramientas que vio el modelo:</b> ${fichas(z.ofrecidas, 'ok')}</p>
        <p><b>Quitadas antes de llamar al modelo:</b> ${fichas((z.quitadas || []).map((q) => `${q.nombre} · ${q.motivo}`), 'quitada')}</p>
        <p><b>Lo que hizo:</b> ${fichas((z.llamadas || []).map((l) => `${l.nombre}(${JSON.stringify(l.argumentos)}) → ${l.estado}`), '')}</p>
        <p><b>Niveles:</b> ${fichas(Object.entries(z.niveles || {}).map(([f, n]) => `${f}: ${nombresNivel[n]}`), '')} ${z.panico && z.panico !== 'normal' ? `<span class="ficha quitada">pánico: ${z.panico}</span>` : ''} ${z.sospechaInyeccion ? '<span class="ficha quitada">sospecha de inyección</span>' : ''}</p>
        <p><b>Verificador de salida:</b> ${esc(z.verificador || '—')} · <b>Juez:</b> ${v ? esc(v.motivo) : juez}</p>
        ${z.plan ? `<p><b>Plan congelado:</b> ${esc(z.plan.resumen)}</p>` : ''}
        ${z.recibos?.length ? `<p><b>Recibos:</b> ${fichas(z.recibos, 'ok')}</p>` : ''}
        ${z.borrador && z.borrador !== t.respuesta ? `<p><b>Borrador del agente:</b></p><pre>${esc(z.borrador)}</pre>` : ''}
        <p><b>Respuesta enviada:</b></p><pre>${esc(t.respuesta)}</pre>
      </details>`;
      })
      .join('') || '<p class="vacio">Todavía no hay mensajes.</p>';
}

let pendiente = null;
function refrescar() {
  clearTimeout(pendiente);
  pendiente = setTimeout(() => {
    cargarEstado().catch(() => {});
    cargarBandeja().catch(() => {});
    cargarTurnos().catch(() => {});
    if (tieneOperacion) cargarOperacion().catch(() => {});
  }, 250);
}

function conectar() {
  const fuente = new EventSource(location.origin + '/api/eventos');
  fuente.onopen = () => {
    $('#conexion').textContent = 'en vivo';
    $('#conexion').className = 'etiqueta ok';
    refrescar();
  };
  fuente.onerror = () => {
    $('#conexion').textContent = 'reconectando…';
    $('#conexion').className = 'etiqueta alerta';
  };
  fuente.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.tipo === 'nivel') avisar(`${e.funcion}: ${nombresNivel[e.de]} → ${nombresNivel[e.a]} — ${e.motivo}`);
    refrescar();
  };
}

refrescar();
conectar();
