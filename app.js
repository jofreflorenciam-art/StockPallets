/* Cotizador comercial. La marca sale de config/marca.json; tarifas, dólar y ejecutivos, del Sheet. */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* almacenamiento bloqueado */ } }
};
const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const S = {
  marca: null, cfg: null, tarifas: [], proximo: '', demo: false, tab: 'nueva',
  ej: LS.get('sp_ejecutivo'), cl: null, carta: null, items: [], notas: '', totales: true,
  filtroCat: '', generada: null, guardando: false,
  clientes: [], condHoja: [], cond: null, condTocada: false, enImpresion: null,
  quotes: null, fEj: '', fMes: '', seq: 0
};

/* ── Fechas: una sola función para leer cualquier formato ── */
function parseFecha(v) {
  if (v instanceof Date) return isNaN(v) ? null : v;
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const d = new Date(s); return isNaN(d) ? null : d; }
  return null;
}
const dos = n => String(n).padStart(2, '0');
function fmtFecha(v) {
  const d = parseFecha(v);
  return d ? `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()}` : String(v ?? '');
}
const hoy = () => fmtFecha(new Date());
const claveMes = d => `${d.getFullYear()}-${dos(d.getMonth() + 1)}`;

/* ── Números ── */
function num(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/\s|\$/g, '');
  if (!s) return NaN;
  return parseFloat(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
}
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const fmtPesos = n => '$ ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtNum = n => Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 });
const fmtMiles = n => '$ ' + Math.round(n || 0).toLocaleString('es-AR');
/* Para comparar nombres sin que importen mayúsculas, acentos ni espacios de más. */
const clave = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/* ── API: Google Sheets o modo demostración ── */
async function api(action, datos = {}) {
  if (S.demo) return demoApi(action, datos);
  const r = await fetch(LS.get('sp_api_url'), {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, clave: LS.get('sp_api_clave'), ...datos })
  });
  if (!r.ok) throw new Error('El servidor respondió ' + r.status);
  const j = await r.json();
  if (j && j.error) throw new Error(j.error);
  return j;
}

let demoBase = null;
function demoQuotes() { try { return JSON.parse(LS.get('sp_demo_quotes') || '[]'); } catch (e) { return []; } }
function demoProximo(prefijo) {
  const base = `${prefijo}-${new Date().getFullYear()}-`;
  let max = 1000;
  demoQuotes().forEach(q => { const s = String(q['N° Propuesta']); if (s.startsWith(base)) max = Math.max(max, parseInt(s.slice(base.length), 10) || 0); });
  return base + (max + 1);
}
async function demoApi(action, p) {
  if (!demoBase) demoBase = await (await fetch('config/demo.json')).json();
  const cfg = demoBase.config;
  if (action === 'init') return { config: { ...cfg }, tarifas: demoBase.tarifas.map(t => ({ ...t, usd: num(t.usd) || '', cantPres: num(t.cantPres) || '' })), clientes: demoClientes(), condiciones: demoBase.condiciones || [], proximo: demoProximo(cfg.prefijo) };
  if (action === 'list') return demoQuotes();
  if (action === 'save') {
    // Igual que en el Sheet: una fila por producto; el snapshot, solo en la primera.
    const qs = demoQuotes(), nro = demoProximo(cfg.prefijo), d = new Date();
    const items = JSON.parse(p.snapshot).items;
    items.forEach((it, i) => qs.push({ 'Fecha': p.fecha, 'N° Propuesta': nro, 'Ejecutivo': p.ejecutivo, 'Empresa': p.empresa, 'CUIT': p.cuit, 'Contacto': p.contacto, 'Email': p.email, 'Telefono': p.telefono,
      'N° de línea': i + 1, 'Producto': it.d, 'Unidad': it.u, 'Cantidad': it.c, 'Precio unitario': it.p, 'Subtotal': r2(it.p * it.c),
      'Total sin IVA': p.total, 'Dolar': p.dolar, 'Estado': 'Generada', 'Timestamp': `${fmtFecha(d)} ${dos(d.getHours())}:${dos(d.getMinutes())}`, 'Snapshot': i ? '' : p.snapshot }));
    LS.set('sp_demo_quotes', JSON.stringify(qs));
    LS.set('sp_demo_clientes', JSON.stringify(sumarCliente(demoClientes(), p)));
    return { ok: true, numero: nro };
  }
  if (action === 'status') {
    const qs = demoQuotes(); const filas = qs.filter(x => x['N° Propuesta'] === p.numero);
    filas.forEach(q => { q['Estado'] = p.estado; });
    LS.set('sp_demo_quotes', JSON.stringify(qs));
    return { ok: filas.length > 0 };
  }
  if (action === 'setDolar') { cfg.dolar = num(p.valor); cfg.dolarFecha = hoy(); cfg.dolarModo = 'manual'; return { ok: true, dolar: cfg.dolar, dolarFecha: cfg.dolarFecha, dolarModo: 'manual' }; }
  if (action === 'refreshDolar') throw new Error('La lectura automática del BNA funciona con Google Sheets conectado.');
  throw new Error('Acción desconocida');
}

function demoClientes() {
  try { const g = JSON.parse(LS.get('sp_demo_clientes') || 'null'); if (g) return g; } catch (e) { /* se vuelve a los de ejemplo */ }
  return (demoBase.clientes || []).map(c => ({ ...c }));
}

/* Alta o actualización de un cliente. Un dato vacío no borra el que ya estaba. */
function sumarCliente(lista, d) {
  if (!clave(d.empresa)) return lista;
  let c = lista.find(x => clave(x.empresa) === clave(d.empresa));
  if (!c) { c = { empresa: d.empresa.trim(), cuit: '', contacto: '', email: '', telefono: '' }; lista.push(c); }
  ['cuit', 'contacto', 'email', 'telefono'].forEach(k => { if (String(d[k] || '').trim()) c[k] = String(d[k]).trim(); });
  return lista;
}

/* Junta las filas del historial (una por producto) en una entrada por N° de propuesta.
   Las filas viejas, de una por propuesta, quedan como estaban. */
function agrupar(filas) {
  const porNro = new Map();
  (filas || []).forEach((f, i) => {
    const k = String(f['N° Propuesta'] || '') || `sin-numero-${i}`;
    let q = porNro.get(k);
    if (!q) { q = { ...f, Lineas: [] }; porNro.set(k, q); }
    else if (!q['Snapshot'] && f['Snapshot']) q['Snapshot'] = f['Snapshot'];
    // El servidor puede devolver las líneas ya agrupadas.
    if (Array.isArray(f.Lineas)) q.Lineas.push(...f.Lineas);
    else if (String(f['Producto'] || '').trim()) q.Lineas.push({ linea: num(f['N° de línea']) || q.Lineas.length + 1, producto: String(f['Producto']), unidad: f['Unidad'], cantidad: num(f['Cantidad']), precio: num(f['Precio unitario']), subtotal: num(f['Subtotal']) });
  });
  return [...porNro.values()].map(q => {
    q.Lineas.sort((a, b) => a.linea - b.linea);
    if (q.Lineas.length) q['Productos'] = q.Lineas.map(l => `${fmtNum(l.cantidad)}× ${l.producto}`).join(' | ');
    return q;
  });
}

/* Líneas de producto de una propuesta, también para las guardadas con el formato anterior. */
function lineasDe(q) {
  if (q.Lineas && q.Lineas.length) return q.Lineas;
  let items = [];
  try { items = JSON.parse(q['Snapshot']).items || []; } catch (e) { /* queda el resumen */ }
  if (items.length) return items.map((i, n) => ({ linea: n + 1, producto: i.d, unidad: i.u, cantidad: i.c, precio: i.p, subtotal: r2((i.p || 0) * (i.c || 0)) }));
  return String(q['Productos'] || '').split(' | ').filter(Boolean).map((t, n) => {
    const m = t.match(/^([\d.,]+)×\s*(.*)$/);
    return { linea: n + 1, producto: m ? m[2] : t, unidad: '', cantidad: m ? num(m[1]) : '', precio: '', subtotal: '' };
  });
}

/* ── Arranque ── */
async function iniciar() {
  S.marca = await (await fetch('config/marca.json')).json();
  aplicarMarca();
  nuevaPropuesta(false);
  S.demo = !LS.get('sp_api_url');
  try { await cargarDatos(); }
  catch (e) {
    // Si el Sheet no responde, se puede seguir viendo la herramienta con datos de ejemplo.
    S.demo = true; await cargarDatos();
    toast('No se pudo conectar con Google Sheets: ' + e.message, true);
    S.sinConexion = true;
  }
  document.body.classList.add('listo');
  pintar();
}

function aplicarMarca() {
  const m = S.marca, st = document.documentElement.style;
  const kebab = k => k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  Object.entries(m.colores).forEach(([k, v]) => st.setProperty('--' + kebab(k), v));
  st.setProperty('--f-display', `"${m.fuentes.display}"`);
  st.setProperty('--f-titulos', `"${m.fuentes.titulos}"`);
  st.setProperty('--f-cuerpo', `"${m.fuentes.cuerpo}"`);
  $('#fuentes').href = m.fuentes.googleFonts;
  $('#logoBarra').src = m.logos.blanco;
  $('#logoBarra').alt = m.empresa.nombreComercial;
  ponerTitulo();
}

async function cargarDatos() {
  const d = await api('init');
  S.cfg = d.config; S.tarifas = d.tarifas || []; S.proximo = d.proximo || '';
  // Un Apps Script sin actualizar no manda estas dos listas.
  S.clientes = (d.clientes || []).slice().sort((a, b) => String(a.empresa).localeCompare(String(b.empresa), 'es'));
  S.condHoja = d.condiciones || [];
  if (!S.condTocada) S.cond = null;
  if (!S.cfg.ejecutivos.some(e => e.nombre === S.ej)) S.ej = S.cfg.ejecutivos.length === 1 ? S.cfg.ejecutivos[0].nombre : '';
}

function nuevaPropuesta(repintar = true) {
  S.cl = { empresa: '', contacto: '', cuit: '', email: '', telefono: '', fecha: hoy() };
  S.carta = { ...S.marca.carta, saludo: '' };
  S.items = []; S.notas = ''; S.totales = true; S.generada = null; S.filtroCat = '';
  S.cond = null; S.condTocada = false;
  if (repintar) { cargarDatos().catch(() => {}).then(pintar); }
}

/* ── Precios ── */
const ejecutivo = () => S.cfg.ejecutivos.find(e => e.nombre === S.ej) || null;
const largos = () => String(S.cfg.largosEsquinero || '').split(';').map(num).filter(n => n > 0);
const esLargo = t => /metro/i.test(t.unidad);

function precioLista(it) {
  const t = it.t;
  if (!t || !(t.usd > 0) || !(S.cfg.dolar > 0)) return null;
  let p = t.usd * S.cfg.dolar;
  if (it.modo === 'pres') p *= t.cantPres;
  if (it.modo === 'largo') p *= (it.largo || 0);
  return p > 0 ? r2(p) : null;
}
const precioDe = it => (it.precio != null ? it.precio : precioLista(it));
const subtotal = it => { const p = precioDe(it); return p != null && it.cant > 0 ? r2(p * it.cant) : 0; };
const total = () => r2(S.items.reduce((a, it) => a + subtotal(it), 0));

function textosItem(it) {
  const t = it.t;
  if (!t) return;
  if (it.modo === 'pres') { it.desc = `${t.producto} · ${t.presentacion}`; it.ud = String(t.presentacion).split(/[ (]/)[0].toLowerCase(); }
  else if (it.modo === 'largo') { it.desc = `${t.producto} · ${fmtNum(it.largo)} m`; it.ud = 'unidad'; }
  else { it.desc = t.producto; it.ud = t.unidad; }
}

function agregarItem(codigo) {
  const t = S.tarifas.find(x => x.codigo === codigo);
  if (!t) return;
  const it = { id: ++S.seq, t, cant: 1, precio: null, descEditada: false };
  if (esLargo(t)) { it.modo = 'largo'; it.largo = largos()[0] || 1; }
  // Lo que se vende por kilo se cotiza por rollo/bolsa; el resto, por unidad.
  else it.modo = t.cantPres > 0 && /^kg$/i.test(t.unidad) ? 'pres' : 'unidad';
  textosItem(it);
  S.items.push(it);
}
function agregarLibre() {
  S.items.push({ id: ++S.seq, t: null, modo: 'libre', desc: '', ud: 'unidad', cant: 1, precio: null, descEditada: true });
}

/* ── Condiciones comerciales: opciones de la hoja Condiciones; si no hay, las de marca.json ── */
function condiciones() {
  if (S.cond) return S.cond;
  const validez = (S.cfg && S.cfg.validezDias) || S.marca.documento.validezDias;
  const grupos = new Map(S.marca.condiciones.map(c => [clave(c.titulo), { titulo: c.titulo, base: c.texto, filas: [] }]));
  S.condHoja.forEach((f, i) => {
    const titulo = String(f.condicion || '').trim(), texto = String(f.opcion || '').trim();
    if (!titulo || !texto) return;
    if (!grupos.has(clave(titulo))) grupos.set(clave(titulo), { titulo, base: '', filas: [] });
    const orden = num(f.orden);
    grupos.get(clave(titulo)).filas.push({ texto, orden: isNaN(orden) ? 1000 + i : orden });
  });
  const lista = [...grupos.values()].map(g => {
    const textos = g.filas.length ? g.filas.sort((a, b) => a.orden - b.orden).map(f => f.texto) : [g.base];
    const opciones = textos.map(t => t.replace(/\{validez\}/g, validez));
    return { titulo: g.titulo, opciones, texto: opciones[0], incluir: true };
  });
  // Hasta que lleguen los datos del Sheet no se guarda la lista.
  if (S.cfg) S.cond = lista;
  return lista;
}

function condHTML() {
  return condiciones().map((c, i) => {
    const elegida = c.opciones.indexOf(c.texto);
    return `<div class="cond${c.incluir ? '' : ' fuera'}" data-cond="${i}">
      <label class="cond-tit"><input type="checkbox" data-cond-inc="${i}"${c.incluir ? ' checked' : ''}> ${esc(c.titulo)}</label>
      <select data-cond-op="${i}" aria-label="Opciones de ${esc(c.titulo)}"${c.incluir ? '' : ' disabled'}>
        ${c.opciones.map((o, n) => `<option value="${n}"${n === elegida ? ' selected' : ''}>${esc(o.length > 70 ? o.slice(0, 68).trim() + '…' : o)}</option>`).join('')}
        <option value="-1"${elegida < 0 ? ' selected' : ''} disabled>Texto editado a mano</option>
      </select>
      <textarea data-cond-txt="${i}" rows="${Math.min(5, Math.max(2, Math.ceil(c.texto.length / 70)))}" aria-label="Texto de ${esc(c.titulo)}"${c.incluir ? '' : ' disabled'}>${esc(c.texto)}</textarea>
    </div>`;
  }).join('');
}

/* ── Clientes: lista con búsqueda en el campo Empresa ── */
let comboSel = -1;
function pintarCombo() {
  const caja = $('#comboCli'), campo = $('#empresa'); if (!caja || !campo) return;
  const q = clave(campo.value), exacto = S.clientes.some(c => clave(c.empresa) === q);
  // Con un nombre ya elegido se vuelve a mostrar la lista completa, para poder cambiarlo.
  const lista = S.clientes.map((c, i) => ({ c, i }))
    .filter(x => !q || exacto || clave(`${x.c.empresa} ${x.c.cuit}`).includes(q)).slice(0, 40);
  comboSel = Math.min(comboSel, lista.length - 1);
  caja.innerHTML = lista.map((x, n) => `<button type="button" tabindex="-1" class="combo-op${n === comboSel ? ' sel' : ''}" data-cli="${x.i}"><b>${esc(x.c.empresa)}</b><span>${esc([x.c.cuit, x.c.contacto].filter(Boolean).join(' · '))}</span></button>`).join('') ||
    '<div class="combo-nada">Cliente nuevo: se suma a la lista al generar la propuesta.</div>';
  caja.hidden = !S.clientes.length;
}
function cerrarCombo() { const c = $('#comboCli'); if (c) c.hidden = true; comboSel = -1; }

/* Completa los datos del cliente. Con soloVacios no pisa lo que ya está escrito. */
function usarCliente(c, soloVacios) {
  ['empresa', 'cuit', 'contacto', 'email', 'telefono'].forEach(k => {
    if (!soloVacios || !S.cl[k].trim()) S.cl[k] = String(c[k] ?? '');
    const el = $(`[data-b="cl.${k}"]`); if (el) el.value = S.cl[k];
  });
  const s = $('[data-b="carta.saludo"]'); if (s) s.placeholder = saludo();
  pintarPrevia();
}

/* ── Snapshot liviano: lo justo para rehacer el PDF ── */
function armarSnapshot() {
  const e = ejecutivo() || {};
  return {
    v: 1, fecha: S.cl.fecha,
    ej: { n: e.nombre || '', c: e.cargo || '', e: e.email || '', t: e.telefono || '' },
    cl: { ...S.cl },
    carta: { ...S.carta, saludo: saludo() },
    items: S.items.map(it => ({ d: it.desc, u: it.ud, c: it.cant, p: precioDe(it) })),
    notas: S.notas, tot: S.totales ? 1 : 0,
    cond: condiciones().filter(c => c.incluir && c.texto.trim()).map(c => [c.titulo, c.texto.trim()]),
    aviso: S.marca.documento.avisoPrecios
  };
}
function saludo() {
  if (S.carta.saludo.trim()) return S.carta.saludo.trim();
  return S.cl.contacto.trim() ? S.marca.carta.saludo.replace('{contacto}', S.cl.contacto.trim()) : 'Estimados:';
}

/* ── Hoja de la propuesta (sirve para la vista previa, el PDF y el historial) ── */
function hojaHTML(sn, numero) {
  const m = S.marca, e = m.empresa, cl = sn.cl || {};
  const items = sn.items || [];
  const tot = r2(items.reduce((a, i) => a + (i.p || 0) * (i.c || 0), 0));
  const dato = (et, v) => v ? `<div><span>${et}</span> ${esc(v)}</div>` : '';
  const parr = t => (t && String(t).trim() ? `<p>${esc(t).replace(/\n/g, '<br>')}</p>` : '');
  const conds = (sn.cond || []).map(c => `<p><b>${esc(c[0])}:</b> ${esc(c[1]).replace(/\n/g, '<br>')}</p>`);
  return `<article class="hoja">
    <div class="h-cab">
      <img class="h-logo" src="${esc(m.logos.color)}" alt="${esc(e.nombreComercial)}">
      <div class="h-tit"><div class="t">Cotización</div>
        <div class="n">${numero ? 'N° ' + esc(numero) : ''}</div>
        <div class="f">Fecha: ${esc(fmtFecha(sn.fecha))}</div></div>
    </div>
    <div class="h-cli">
      <div class="emp">${esc(cl.empresa || 'Cliente')}</div>
      ${dato('CUIT:', cl.cuit)}${dato('Contacto:', cl.contacto)}${dato('Email:', cl.email)}${dato('Teléfono:', cl.telefono)}
    </div>
    ${parr(sn.carta.saludo)}${parr(sn.carta.presentacion)}${parr(sn.carta.parrafoLibre)}${parr(sn.carta.transicion)}
    <div class="h-aviso">${esc(sn.aviso)}</div>
    <table>
      <thead><tr><th>Descripción</th><th>Unidad</th><th class="num">Cantidad</th><th class="num">Precio unitario</th>${sn.tot ? '<th class="num">Subtotal</th>' : ''}</tr></thead>
      <tbody>${items.map(i => `<tr><td>${esc(i.d)}</td><td>${esc(i.u)}</td><td class="num">${fmtNum(i.c)}</td>
        <td class="num">${i.p != null ? fmtPesos(i.p) + ' <span class="iva">+ IVA</span>' : '—'}</td>
        ${sn.tot ? `<td class="num">${fmtPesos((i.p || 0) * (i.c || 0))}</td>` : ''}</tr>`).join('') ||
        `<tr><td colspan="${sn.tot ? 5 : 4}" style="color:#999">Sin productos cargados.</td></tr>`}</tbody>
      ${sn.tot && items.length ? `<tfoot><tr><td colspan="4" class="num">Total sin IVA</td><td class="num">${fmtPesos(tot)}</td></tr></tfoot>` : ''}
    </table>
    ${sn.notas && sn.notas.trim() ? `<div class="h-notas"><b>Notas:</b> ${esc(sn.notas.trim())}</div>` : ''}
    <div class="h-cierre">${parr(sn.carta.cierre)}${parr(sn.carta.despedida)}</div>
    <div class="h-firma"><div class="nom">${esc(sn.ej.n)}</div>
      ${sn.ej.c ? `<div>${esc(sn.ej.c)} · ${esc(e.nombreComercial)}</div>` : `<div>${esc(e.nombreComercial)}</div>`}
      <div>${[sn.ej.e, sn.ej.t].filter(Boolean).map(esc).join(' · ')}</div></div>
    ${conds.length ? `<div class="h-cond"><div class="h-cond-ini"><h3>Condiciones comerciales</h3>${conds[0]}</div>${conds.slice(1).join('')}</div>` : ''}
    <div class="h-pie">
      <div><b>${esc(e.razonSocial)}</b>${e.cuit ? ' · CUIT ' + esc(e.cuit) : ''}<br>${esc(e.direccion)}<br>${esc(e.certificacion)}</div>
      <div class="der">${esc(e.telefono)} · ${esc(e.email)}<br>${esc(e.web)} · ${esc(e.instagram)}<br><span class="lema">${esc(e.lema)}</span></div>
    </div>
  </article>`;
}

async function imprimir(sn, numero) {
  const raiz = $('#printRoot');
  raiz.innerHTML = hojaHTML(sn, numero);
  const img = $('img', raiz);
  if (img && !img.complete) await new Promise(r => { img.onload = img.onerror = r; });
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  S.enImpresion = { sn, numero };
  document.title = nombreArchivo(numero);
  window.print();
}

/* ── Nombre del archivo PDF ──
   Chrome propone como nombre el título de la pestaña. El título queda puesto todo el tiempo
   que la propuesta está en pantalla: no se restablece al imprimir, porque hay navegadores que
   avisan que terminaron antes de que se elija dónde guardar. */
const nombreArchivo = numero => `${S.marca.documento.tituloArchivo} ${numero || ''}`.trim();
function propuestaEnPantalla() {
  const m = $('#modal');
  if (m && !m.hidden && m._sn) return { sn: m._sn, numero: m._nro };
  if (S.tab === 'nueva' && S.generada) return { sn: S.generada.snap, numero: S.generada.numero };
  return null;
}
function ponerTitulo() {
  if (!S.marca) return;
  const a = propuestaEnPantalla();
  document.title = a ? nombreArchivo(a.numero) : 'Cotizador · ' + S.marca.empresa.nombreComercial;
}
function cerrarModal() { $('#modal').hidden = true; ponerTitulo(); }

// También vale para Ctrl+P y el menú Imprimir del navegador.
window.addEventListener('beforeprint', () => {
  if (!S.marca) return;
  const a = S.enImpresion || propuestaEnPantalla();
  if (!a) { $('#printRoot').innerHTML = '<p>Para imprimir, primero generá la propuesta o abrila desde el historial con «Ver PDF».</p>'; return; }
  if (!S.enImpresion) $('#printRoot').innerHTML = hojaHTML(a.sn, a.numero);
  document.title = nombreArchivo(a.numero);
});
window.addEventListener('afterprint', () => { S.enImpresion = null; });

/* ── Pintado general ── */
function pintar() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('activa', b.dataset.tab === S.tab));
  const c = S.cfg;
  $('#chipDolar').innerHTML = c.dolar > 0 ? `Dólar BNA venta<br><b>${fmtPesos(c.dolar)}</b> · ${esc(fmtFecha(c.dolarFecha))}${c.dolarModo === 'manual' ? ' · manual' : ''}` : 'Dólar sin cargar';
  $('#aviso').innerHTML = S.demo ? (S.sinConexion
    ? 'Sin conexión con Google Sheets: se muestran datos de ejemplo y nada se guarda en el Sheet. <a href="#" data-ir="config">Revisar conexión</a>'
    : 'Modo demostración: tarifas de ejemplo y propuestas guardadas solo en este navegador. <a href="#" data-ir="config">Conectar con Google Sheets</a>') : '';
  const v = $('#vista');
  if (S.tab === 'nueva') { v.innerHTML = vistaNueva(); pintarCatalogo(); pintarLineas(); pintarPrevia(); }
  else if (S.tab === 'historial') { v.innerHTML = vistaHistorial(); if (S.quotes === null) cargarHistorial(); }
  else v.innerHTML = vistaConfig();
  ponerTitulo();
}

/* ── Pestaña: nueva propuesta ── */
function vistaNueva() {
  const cl = S.cl, ca = S.carta;
  const campo = (et, ruta, val, cls = 'g3', extra = '') => `<div class="${cls}"><label class="c">${et}</label><input type="text" data-b="${ruta}" value="${esc(val)}" ${extra}></div>`;
  const area = (et, ruta, val) => `<div class="g6"><label class="c">${et}</label><textarea data-b="${ruta}" rows="2">${esc(val)}</textarea></div>`;
  return `<div class="dos">
  <div class="editor">
    <section class="bloque"><h2><span class="n">01</span> Ejecutivo comercial <small>Firma la propuesta. Se recuerda en este equipo.</small></h2>
      <select id="selEj"><option value="">Elegir ejecutivo…</option>${S.cfg.ejecutivos.map(e => `<option${e.nombre === S.ej ? ' selected' : ''}>${esc(e.nombre)}</option>`).join('')}</select>
    </section>
    <section class="bloque"><h2><span class="n">02</span> Cliente <small>N° de propuesta: ${esc(S.generada ? S.generada.numero : S.proximo || '—')}${S.generada ? '' : ' (se confirma al generar)'}</small></h2>
      <div class="grilla">
        <div class="g4 combo"><label class="c" for="empresa">Empresa</label>
          <input type="text" id="empresa" data-b="cl.empresa" value="${esc(cl.empresa)}" autocomplete="off" placeholder="${S.clientes.length ? 'Buscar un cliente o escribir uno nuevo' : ''}">
          <div class="combo-lista" id="comboCli" hidden></div></div>${campo('Fecha (dd/mm/aaaa)', 'cl.fecha', cl.fecha, 'g2', 'inputmode="numeric" placeholder="dd/mm/aaaa"')}
        ${campo('Contacto', 'cl.contacto', cl.contacto)}${campo('CUIT', 'cl.cuit', cl.cuit)}
        ${campo('Email', 'cl.email', cl.email)}${campo('Teléfono', 'cl.telefono', cl.telefono)}
      </div>
    </section>
    <section class="bloque"><h2><span class="n">03</span> Productos <small>Precios en pesos sin IVA, calculados con el dólar del día.</small></h2>
      <div class="catalogo">
        <input type="search" id="buscaCat" placeholder="Buscar en el catálogo: film, fleje, esquinero, pallet…" value="${esc(S.filtroCat)}">
        <div class="cat-lista" id="catLista"></div>
        <div class="cat-pie"><span class="mudo">¿No está en la lista? Embalajes, cajones y productos a medida:</span><button class="btn chico" data-acc="libre">+ Ítem a medida</button></div>
      </div>
      <div class="lineas" id="lineas"></div>
    </section>
    <section class="bloque"><h2><span class="n">04</span> Condiciones y plazos <small>Elegí una opción o editá el texto. Sin tilde, no sale.</small></h2>
      <div class="conds">${condHTML()}</div>
    </section>
    <section class="bloque"><h2><span class="n">05</span> Carta y notas</h2>
      <label class="c">Notas de esta cotización (aparecen debajo de la tabla)</label>
      <textarea data-b="notas" rows="2" placeholder="Ej.: Los precios incluyen flete dentro del Gran Mendoza.">${esc(S.notas)}</textarea>
      <label class="check"><input type="checkbox" id="chkTot"${S.totales ? ' checked' : ''}> Mostrar subtotales y total en la propuesta</label>
      <details class="carta" style="margin-top:14px"><summary>Editar los textos de la carta</summary>
        <div class="grilla">
          ${campo('Saludo (vacío = automático)', 'carta.saludo', ca.saludo, 'g6', `placeholder="${esc(saludo())}"`)}
          ${area('Presentación', 'carta.presentacion', ca.presentacion)}${area('Párrafo libre', 'carta.parrafoLibre', ca.parrafoLibre)}
          ${area('Transición hacia la tabla', 'carta.transicion', ca.transicion)}${area('Cierre', 'carta.cierre', ca.cierre)}
          ${campo('Despedida', 'carta.despedida', ca.despedida, 'g6')}
        </div></details>
    </section>
    <div class="pie-editor" id="pieEditor">${pieEditor()}</div>
  </div>
  <aside class="previa"><div class="previa-tit"><span>Vista previa</span><span>así lo recibe el cliente</span></div>
    <div class="previa-marco" id="previa"></div></aside>
  </div>`;
}

function pieEditor() {
  if (S.generada) return `<div class="exito"><strong>Propuesta ${esc(S.generada.numero)} guardada</strong>
    ${esc(S.generada.snap.cl.empresa)} · ${esc(fmtFecha(S.generada.snap.fecha))}${S.demo ? ' · guardada en este navegador (demostración)' : ' · registrada en Google Sheets'}
    <div class="acciones"><button class="btn oscuro" data-acc="reimprimir">Abrir PDF otra vez</button><button class="btn" data-acc="nueva">Nueva propuesta</button></div>
    <p class="ayuda-pdf">En «Destino» elegí <b>Guardar como PDF</b>: el archivo sale como «${esc(nombreArchivo(S.generada.numero))}». Con «Microsoft Print to PDF», Windows no propone el nombre.</p></div>`;
  return `<button class="btn principal" data-acc="generar"${S.guardando ? ' disabled' : ''}>${S.guardando ? 'Guardando…' : 'Generar propuesta'}</button>
    <span class="mudo" style="font-size:13px">Guarda la propuesta, le asigna el número y abre el PDF.</span>`;
}

function pintarCatalogo() {
  const caja = $('#catLista'); if (!caja) return;
  const q = S.filtroCat.trim().toLowerCase();
  const lista = S.tarifas.filter(t => !q || `${t.producto} ${t.categoria} ${t.presentacion}`.toLowerCase().includes(q));
  let html = '', cat = null;
  lista.forEach(t => {
    if (t.categoria !== cat) { cat = t.categoria; html += `<div class="cat-grupo">${esc(cat)}</div>`; }
    const base = t.usd > 0 && S.cfg.dolar > 0 ? t.usd * S.cfg.dolar : null;
    const pres = t.cantPres > 0 && /^kg$/i.test(t.unidad);
    const precio = base == null ? 'a cotizar' : pres ? `${fmtPesos(base * t.cantPres)} / ${esc(t.presentacion.toLowerCase())}` : `${fmtPesos(base)} / ${esc(t.unidad)}`;
    html += `<button class="cat-item" data-add="${esc(t.codigo)}"><span class="nom">${esc(t.producto)}</span><span class="pre">${precio}</span><span class="mas">+</span></button>`;
  });
  caja.innerHTML = html || '<div class="cat-grupo">Sin resultados. Usá «Ítem a medida».</div>';
}

function pintarLineas() {
  const caja = $('#lineas'); if (!caja) return;
  if (!S.items.length) { caja.innerHTML = '<div class="vacio">Todavía no hay productos. Elegilos del catálogo o agregá un ítem a medida.</div>'; return; }
  caja.innerHTML = `<div class="cab-lineas"><span>Descripción</span><span>Cantidad</span><span>Precio unit.</span><span class="der">Subtotal</span><span></span></div>` +
    S.items.map(it => {
      const t = it.t, lista = precioLista(it);
      let extra = '';
      if (it.modo === 'libre') extra = `Unidad <input type="text" class="corto" data-i="${it.id}" data-f="ud" value="${esc(it.ud)}">`;
      else if (it.modo === 'largo') extra = `Largo (m) <input type="number" class="corto" min="0.1" step="0.01" list="largosStd" data-i="${it.id}" data-f="largo" value="${it.largo}"> <span>por unidad</span>`;
      else if (t.cantPres > 0) extra = `Se cotiza por <select data-i="${it.id}" data-f="modo"><option value="pres"${it.modo === 'pres' ? ' selected' : ''}>${esc(t.presentacion)}</option><option value="unidad"${it.modo === 'unidad' ? ' selected' : ''}>${esc(t.unidad)}</option></select>`;
      else extra = `Por ${esc(t.unidad)}`;
      const falta = precioDe(it) == null;
      return `<div class="linea" data-linea="${it.id}">
        <div><input type="text" data-i="${it.id}" data-f="desc" value="${esc(it.desc)}" placeholder="Descripción del producto o embalaje">
          <div class="extra">${extra}</div></div>
        <input type="number" min="0" step="any" data-i="${it.id}" data-f="cant" value="${it.cant}">
        <div><input type="number" min="0" step="any" class="${falta ? 'falta' : ''}" data-i="${it.id}" data-f="precio" value="${it.precio != null ? it.precio : ''}" placeholder="${lista != null ? fmtNum(lista) : 'Precio'}">
          <div class="pista" data-pista="${it.id}">${pista(it)}</div></div>
        <div class="sub" data-sub="${it.id}">${fmtPesos(subtotal(it))}</div>
        <button class="quitar" title="Quitar" data-del="${it.id}">×</button>
      </div>`;
    }).join('') +
    `<datalist id="largosStd">${largos().map(l => `<option value="${l}">`).join('')}</datalist>
     <div class="total-linea"><span class="mudo">Total sin IVA</span><b id="totalEd">${fmtPesos(total())}</b></div>`;
}
function pista(it) {
  const lista = precioLista(it);
  if (lista == null) return it.precio == null ? 'Sin precio de lista: cargalo a mano' : 'Precio manual';
  return it.precio == null ? 'Precio de lista' : `Lista ${fmtPesos(lista)} · <button class="enlace" data-lista="${it.id}">usar lista</button>`;
}

let tPrevia = null;
function pintarPrevia() {
  clearTimeout(tPrevia);
  tPrevia = setTimeout(() => { const p = $('#previa'); if (p) p.innerHTML = hojaHTML(S.generada ? S.generada.snap : armarSnapshot(), S.generada ? S.generada.numero : S.proximo); }, 120);
}

async function generar() {
  const errores = [];
  if (!ejecutivo()) errores.push('elegí el ejecutivo comercial');
  if (!S.cl.empresa.trim()) errores.push('completá la empresa');
  if (!parseFecha(S.cl.fecha) || !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(S.cl.fecha.trim())) errores.push('la fecha debe ser dd/mm/aaaa');
  if (!S.items.length) errores.push('agregá al menos un producto');
  if (S.items.some(it => !it.desc.trim())) errores.push('hay ítems sin descripción');
  if (S.items.some(it => !(precioDe(it) > 0) || !(it.cant > 0))) errores.push('hay ítems sin precio o sin cantidad');
  if (errores.length) return toast('Antes de generar: ' + errores.join('; ') + '.', true);
  S.cl.fecha = fmtFecha(S.cl.fecha);
  const snap = armarSnapshot();
  S.guardando = true; $('#pieEditor').innerHTML = pieEditor();
  try {
    const r = await api('save', {
      fecha: snap.fecha, ejecutivo: snap.ej.n, empresa: S.cl.empresa.trim(), cuit: S.cl.cuit.trim(), contacto: S.cl.contacto.trim(),
      email: S.cl.email.trim(), telefono: S.cl.telefono.trim(),
      productos: S.items.map(it => `${fmtNum(it.cant)}× ${it.desc}`).join(' | '),
      total: total(), dolar: S.cfg.dolar, snapshot: JSON.stringify(snap)
    });
    S.generada = { numero: r.numero, snap };
    sumarCliente(S.clientes, snap.cl);
    S.quotes = null;
    S.guardando = false;
    pintar();
    setTimeout(() => imprimir(snap, r.numero), 300);
  } catch (e) {
    S.guardando = false; $('#pieEditor').innerHTML = pieEditor();
    toast('No se pudo guardar: ' + e.message, true);
  }
}

/* ── Pestaña: historial y dashboard ── */
async function cargarHistorial() {
  try { S.quotes = agrupar(await api('list')); }
  catch (e) { S.quotes = []; toast('No se pudo leer el historial: ' + e.message, true); }
  if (S.tab === 'historial') pintar();
}
function filtradas() {
  return (S.quotes || []).filter(q => {
    if (S.fEj && q['Ejecutivo'] !== S.fEj) return false;
    if (S.fMes) { const d = parseFecha(q['Fecha']); if (!d || claveMes(d) !== S.fMes) return false; }
    return true;
  });
}
function tendencia(a, b) {
  if (!b) return a ? '<span class="sube">▲ nuevo</span>' : '<span>=</span>';
  const p = Math.round((a - b) / b * 100);
  return p > 0 ? `<span class="sube">▲ ${p}%</span>` : p < 0 ? `<span class="baja">▼ ${Math.abs(p)}%</span>` : '<span>= igual</span>';
}
function barras(datos) {
  const max = Math.max(...datos.map(d => d.n), 1);
  return `<div class="barras">${datos.map((d, i) => `<div class="b${i === datos.length - 1 ? ' act' : ''}"><span>${d.n || ''}</span><i style="height:${Math.round(d.n / max * 100)}%"></i><em>${esc(d.l)}</em></div>`).join('')}</div>`;
}
const claseEstado = s => (s === 'En negociación' ? 'e-neg' : 'e-' + s);

function vistaHistorial() {
  if (S.quotes === null) return '<p class="mudo">Cargando historial…</p>';
  const todas = S.quotes, fq = filtradas();
  const fechaDe = q => parseFecha(q['Fecha']);
  const ahora = new Date();
  const lun = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - ((ahora.getDay() + 6) % 7));
  const semanas = [];
  for (let i = 7; i >= 0; i--) {
    const a = new Date(lun.getFullYear(), lun.getMonth(), lun.getDate() - 7 * i), b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 7);
    semanas.push({ l: `${dos(a.getDate())}/${dos(a.getMonth() + 1)}`, n: fq.filter(q => { const d = fechaDe(q); return d && d >= a && d < b; }).length });
  }
  const meses = [];
  for (let i = 5; i >= 0; i--) {
    const a = new Date(ahora.getFullYear(), ahora.getMonth() - i, 1), k = claveMes(a);
    meses.push({ l: `${MESES[a.getMonth()]} ${String(a.getFullYear()).slice(2)}`, n: fq.filter(q => { const d = fechaDe(q); return d && claveMes(d) === k; }).length });
  }
  const sem = semanas[7].n, semAnt = semanas[6].n, mes = meses[5].n, mesAnt = meses[4].n;
  const acept = fq.filter(q => q['Estado'] === 'Aceptada').length;
  const tasa = fq.length ? Math.round(acept / fq.length * 100) : 0;
  const monto = fq.reduce((a, q) => a + (num(q['Total sin IVA']) || 0), 0);
  const estados = S.marca.estados;
  const porEstado = estados.map(s => ({ s, n: fq.filter(q => (q['Estado'] || 'Generada') === s).length }));
  const maxEst = Math.max(...porEstado.map(x => x.n), 1);
  const porEj = {};
  fq.forEach(q => { const n = q['Ejecutivo'] || '—'; (porEj[n] = porEj[n] || { t: 0, a: 0, m: 0 }); porEj[n].t++; if (q['Estado'] === 'Aceptada') porEj[n].a++; porEj[n].m += num(q['Total sin IVA']) || 0; });
  const prod = {};
  // Cada producto cuenta una sola vez por propuesta, aunque ocupe varias líneas.
  fq.forEach(q => new Set(lineasDe(q).map(l => String(l.producto).split(' · ')[0].trim()).filter(Boolean)).forEach(n => { prod[n] = (prod[n] || 0) + 1; }));
  const top = Object.entries(prod).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const mesesDisp = [...new Set(todas.map(q => { const d = fechaDe(q); return d ? claveMes(d) : null; }).filter(Boolean))].sort().reverse();
  const ejs = [...new Set([...S.cfg.ejecutivos.map(e => e.nombre), ...todas.map(q => q['Ejecutivo']).filter(Boolean)])];
  const recientes = fq.map(q => q).reverse().slice(0, 50);

  return `<div class="filtros">
    <div><label class="c">Ejecutivo</label><select id="fEj"><option value="">Todos</option>${ejs.map(n => `<option${n === S.fEj ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div><label class="c">Mes</label><select id="fMes"><option value="">Todo el período</option>${mesesDisp.map(k => { const [a, m] = k.split('-'); return `<option value="${k}"${k === S.fMes ? ' selected' : ''}>${MESES[+m - 1]} ${a}</option>`; }).join('')}</select></div>
    <div class="esp"><button class="btn" data-acc="recargar">Actualizar</button><button class="btn oscuro" data-acc="excel">Exportar a Excel</button></div>
  </div>
  <div class="cifras">
    <div class="cifra"><div class="v">${fq.length}</div><div class="l">Propuestas</div><div class="s">${S.fEj || S.fMes ? 'con los filtros aplicados' : 'en total'}</div></div>
    <div class="cifra"><div class="v">${sem}</div><div class="l">Esta semana</div><div class="s">${tendencia(sem, semAnt)} vs. anterior (${semAnt})</div></div>
    <div class="cifra"><div class="v">${mes}</div><div class="l">Este mes</div><div class="s">${tendencia(mes, mesAnt)} vs. anterior (${mesAnt})</div></div>
    <div class="cifra"><div class="v">${tasa}%</div><div class="l">Aceptación</div><div class="s">${acept} de ${fq.length}</div></div>
    <div class="cifra"><div class="v">${fmtMiles(monto)}</div><div class="l">Cotizado sin IVA</div><div class="s">suma de propuestas</div></div>
  </div>
  <div class="panel">
    <div class="sec"><h3>Semana vs. semana <small>últimas 8</small></h3>${barras(semanas)}</div>
    <div class="sec"><h3>Mes vs. mes <small>últimos 6</small></h3>${barras(meses)}</div>
    <div class="sec"><h3>Embudo</h3>${porEstado.map(x => `<div class="fila-barra"><span class="t">${esc(x.s)}</span><span class="r"><i class="${claseEstado(x.s)}" style="width:${x.n / maxEst * 100}%"></i></span><b>${x.n}</b></div>`).join('')}</div>
  </div>
  <div class="panel tres">
    <div class="sec"><h3>Por ejecutivo</h3><table class="lista"><thead><tr><th>Nombre</th><th class="num">Prop.</th><th class="num">Acept.</th><th class="num">%</th><th class="num">Cotizado</th></tr></thead>
      <tbody>${Object.entries(porEj).map(([n, d]) => `<tr><td>${esc(n)}</td><td class="num">${d.t}</td><td class="num">${d.a}</td><td class="num">${Math.round(d.a / d.t * 100)}%</td><td class="num">${fmtMiles(d.m)}</td></tr>`).join('') || '<tr><td colspan="5" class="mudo">Sin datos</td></tr>'}</tbody></table></div>
    <div class="sec"><h3>Productos más cotizados</h3>${top.map(([n, c]) => `<div class="fila-barra ancha"><span class="t" title="${esc(n)}">${esc(n)}</span><span class="r"><i style="width:${c / top[0][1] * 100}%"></i></span><b>${c}</b></div>`).join('') || '<p class="mudo">Sin datos</p>'}</div>
  </div>
  <div class="sec"><h3>Últimas propuestas <small>${recientes.length} de ${fq.length}</small></h3>
  <div class="tabla-marco"><table class="lista"><thead><tr><th>N°</th><th>Fecha</th><th>Ejecutivo</th><th>Empresa</th><th>Productos</th><th class="num">Total sin IVA</th><th>Estado</th><th></th></tr></thead>
    <tbody>${recientes.map(q => { const s = q['Estado'] || 'Generada'; return `<tr>
      <td class="nro">${esc(q['N° Propuesta'])}</td><td>${esc(fmtFecha(q['Fecha']))}</td><td>${esc(q['Ejecutivo'])}</td><td>${esc(q['Empresa'])}</td>
      <td class="prod" title="${esc(q['Productos'])}">${esc(q['Productos'])}</td><td class="num">${fmtPesos(num(q['Total sin IVA']) || 0)}</td>
      <td><span class="punto ${claseEstado(s)}"></span><select data-estado="${esc(q['N° Propuesta'])}">${estados.map(o => `<option${o === s ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></td>
      <td>${q['Snapshot'] ? `<button class="btn chico" data-pdf="${esc(q['N° Propuesta'])}">Ver PDF</button>` : ''}</td></tr>`; }).join('') ||
      '<tr><td colspan="8" class="mudo">Todavía no hay propuestas con estos filtros.</td></tr>'}</tbody></table></div></div>`;
}

function verPDF(numero) {
  const q = (S.quotes || []).find(x => String(x['N° Propuesta']) === String(numero));
  if (!q) return;
  let sn;
  try { sn = JSON.parse(q['Snapshot']); } catch (e) { return toast('El registro de esta propuesta está dañado y no se puede reconstruir.', true); }
  const m = $('#modal');
  m.innerHTML = `<div class="m-barra"><button class="btn principal" data-acc="imprimirModal">Imprimir / guardar PDF</button><button class="btn" data-acc="cerrarModal">Cerrar</button></div><div class="m-hoja">${hojaHTML(sn, numero)}</div>`;
  m.hidden = false; m._sn = sn; m._nro = numero;
  ponerTitulo();
}

/* Una fila por producto. «Total sin IVA» es el de toda la propuesta y se repite. */
function filasExcel(propuestas) {
  const comunes = ['N° Propuesta', 'Fecha', 'Ejecutivo', 'Empresa', 'CUIT', 'Contacto', 'Email', 'Telefono'];
  const numeroO = v => (v === '' || v == null || isNaN(num(v)) ? '' : num(v));
  const filas = [[...comunes, 'N° de línea', 'Producto', 'Unidad', 'Cantidad', 'Precio unitario', 'Subtotal', 'Total sin IVA', 'Estado']];
  propuestas.forEach(q => {
    const base = comunes.map(c => (c === 'Fecha' ? fmtFecha(q[c]) : String(q[c] ?? '')));
    const lineas = lineasDe(q);
    (lineas.length ? lineas : [{}]).forEach(l => filas.push([...base, l.linea ?? '', String(l.producto ?? ''), String(l.unidad ?? ''), numeroO(l.cantidad), numeroO(l.precio), numeroO(l.subtotal), num(q['Total sin IVA']) || 0, String(q['Estado'] || 'Generada')]));
  });
  return filas;
}

async function exportarExcel() {
  const fq = filtradas();
  if (!fq.length) return toast('No hay propuestas para exportar.', true);
  try {
    if (!window.XLSX) await new Promise((ok, mal) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; s.onload = ok; s.onerror = () => mal(new Error('no se pudo cargar el exportador')); document.head.appendChild(s); });
    const ws = XLSX.utils.aoa_to_sheet(filasExcel(fq));
    ws['!cols'] = [14, 11, 22, 26, 15, 20, 26, 16, 10, 44, 13, 10, 15, 14, 14, 14].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cotizaciones');
    XLSX.writeFile(wb, `Cotizaciones ${S.marca.empresa.nombreComercial.replace(/[^\w ]/g, '')} ${hoy().replace(/\//g, '-')}.xlsx`);
  } catch (e) { toast('No se pudo exportar: ' + e.message, true); }
}

/* ── Pestaña: configuración ── */
function vistaConfig() {
  const c = S.cfg, conectado = !S.demo;
  return `<div class="conf">
    <section class="bloque"><h2><span class="n">01</span> Conexión con Google Sheets <small>${conectado ? 'Conectado' : 'Sin conectar'}</small></h2>
      <p>Pegá la dirección de la aplicación web del Apps Script y la clave que te pasó quien administra. Se guardan solo en este navegador.</p>
      <div class="fila"><div style="flex:2"><label class="c">Dirección (URL) del Apps Script</label><input type="text" id="apiUrl" value="${esc(LS.get('sp_api_url'))}" placeholder="https://script.google.com/macros/s/…/exec"></div>
        <div><label class="c">Clave</label><input type="password" id="apiClave" value="${esc(LS.get('sp_api_clave'))}" autocomplete="off"></div>
        <button class="btn oscuro" data-acc="guardarApi">Guardar y probar</button></div>
      <div id="resConexion"></div>
    </section>
    <section class="bloque"><h2><span class="n">02</span> Dólar <small>BNA billete, tipo vendedor</small></h2>
      <div class="fila"><div><div class="dolar-grande">${c.dolar > 0 ? fmtPesos(c.dolar) : '—'}</div>
        <p style="margin-top:6px">Cotización del ${esc(fmtFecha(c.dolarFecha) || '—')} · ${c.dolarModo === 'manual' ? 'cargada a mano (no se actualiza sola)' : 'se actualiza sola una vez por día'}</p></div>
        <div><label class="c">Cargar un valor a mano</label><input type="number" id="dolarManual" min="0" step="any" placeholder="${c.dolar || ''}"></div>
        <button class="btn" data-acc="dolarManual">Usar este valor</button>
        <button class="btn oscuro" data-acc="dolarBna">Traer del BNA ahora</button></div>
      <p style="margin-top:12px" class="mudo">Todos los precios de lista se recalculan con este valor. Las propuestas ya emitidas no cambian.</p>
    </section>
    <section class="bloque"><h2><span class="n">03</span> Ejecutivos y tarifas <small>Se editan en el Sheet</small></h2>
      <ul>${c.ejecutivos.map(e => `<li><b>${esc(e.nombre)}</b> · ${esc(e.cargo)} · ${esc(e.email)} · ${esc(e.telefono)}</li>`).join('') || '<li class="mudo">No hay ejecutivos cargados en la hoja Config.</li>'}</ul>
      <p style="margin-top:14px">${S.tarifas.length} productos en la hoja Tarifas. Prefijo de numeración: <b>${esc(c.prefijo)}</b>. Validez de la oferta: ${esc(c.validezDias)} días.</p>
      <button class="btn" data-acc="recargarDatos">Volver a leer el Sheet</button>
    </section>
  </div>`;
}

async function guardarApi() {
  const res = $('#resConexion');
  LS.set('sp_api_url', $('#apiUrl').value.trim()); LS.set('sp_api_clave', $('#apiClave').value);
  S.demo = !LS.get('sp_api_url'); S.sinConexion = false; S.quotes = null;
  res.textContent = 'Probando…';
  try { await cargarDatos(); pintar(); toast(S.demo ? 'Sin dirección cargada: modo demostración.' : 'Conexión correcta.'); }
  catch (e) { res.style.color = '#b3261e'; res.textContent = 'No se pudo conectar: ' + e.message; }
}
async function cambiarDolar(accion) {
  try {
    const datos = accion === 'setDolar' ? { valor: num($('#dolarManual').value) } : {};
    if (accion === 'setDolar' && !(datos.valor > 0)) return toast('Ingresá un valor mayor a cero.', true);
    const r = await api(accion, datos);
    if (r.ok === false) throw new Error(r.error || 'sin respuesta');
    Object.assign(S.cfg, { dolar: r.dolar, dolarFecha: r.dolarFecha, dolarModo: r.dolarModo });
    pintar(); toast('Dólar actualizado: ' + fmtPesos(r.dolar));
  } catch (e) { toast('No se pudo actualizar el dólar: ' + e.message, true); }
}

/* ── Avisos ── */
let tToast = null;
function toast(msg, error) {
  const t = $('#toast'); t.textContent = msg; t.className = error ? 'error' : ''; t.hidden = false;
  clearTimeout(tToast); tToast = setTimeout(() => { t.hidden = true; }, error ? 6500 : 3200);
}

/* ── Eventos ── */
function fijar(ruta, valor) {
  const [a, b] = ruta.split('.');
  if (b) S[a][b] = valor; else S[a] = valor;
}
document.addEventListener('input', ev => {
  const el = ev.target;
  if (el.dataset.b) { fijar(el.dataset.b, el.value); if (el.id === 'empresa') { comboSel = -1; pintarCombo(); } pintarPrevia(); return; }
  if (el.dataset.condTxt !== undefined) {
    const i = +el.dataset.condTxt, c = condiciones()[i]; c.texto = el.value; S.condTocada = true;
    const s = $(`[data-cond-op="${i}"]`); if (s) s.value = String(c.opciones.indexOf(c.texto));
    pintarPrevia(); return;
  }
  if (el.id === 'buscaCat') { S.filtroCat = el.value; pintarCatalogo(); return; }
  if (el.dataset.i && el.dataset.f !== 'modo') {
    const it = S.items.find(x => x.id === +el.dataset.i); if (!it) return;
    const f = el.dataset.f;
    if (f === 'desc') { it.desc = el.value; it.descEditada = true; }
    else if (f === 'ud') it.ud = el.value;
    else if (f === 'cant') it.cant = num(el.value) || 0;
    else if (f === 'precio') { const v = num(el.value); it.precio = v >= 0 ? v : null; el.classList.toggle('falta', precioDe(it) == null); }
    else if (f === 'largo') {
      it.largo = num(el.value) || 0;
      if (!it.descEditada) { textosItem(it); const d = $(`[data-i="${it.id}"][data-f="desc"]`); if (d) d.value = it.desc; }
      const p = $(`[data-i="${it.id}"][data-f="precio"]`); const l = precioLista(it); if (p) p.placeholder = l != null ? fmtNum(l) : 'Precio';
    }
    const sub = $(`[data-sub="${it.id}"]`); if (sub) sub.textContent = fmtPesos(subtotal(it));
    const pi = $(`[data-pista="${it.id}"]`); if (pi) pi.innerHTML = pista(it);
    const te = $('#totalEd'); if (te) te.textContent = fmtPesos(total());
    pintarPrevia();
  }
});
document.addEventListener('change', ev => {
  const el = ev.target;
  if (el.id === 'selEj') { S.ej = el.value; LS.set('sp_ejecutivo', S.ej); pintarPrevia(); }
  else if (el.id === 'chkTot') { S.totales = el.checked; pintarPrevia(); }
  else if (el.dataset.condInc !== undefined) {
    const i = +el.dataset.condInc; condiciones()[i].incluir = el.checked; S.condTocada = true;
    const fila = $(`[data-cond="${i}"]`); fila.classList.toggle('fuera', !el.checked);
    fila.querySelectorAll('select, textarea').forEach(x => { x.disabled = !el.checked; });
    pintarPrevia();
  }
  else if (el.dataset.condOp !== undefined) {
    const i = +el.dataset.condOp, c = condiciones()[i]; c.texto = c.opciones[+el.value]; S.condTocada = true;
    $(`[data-cond-txt="${i}"]`).value = c.texto; pintarPrevia();
  }
  else if (el.id === 'fEj') { S.fEj = el.value; pintar(); }
  else if (el.id === 'fMes') { S.fMes = el.value; pintar(); }
  else if (el.dataset.f === 'modo') {
    const it = S.items.find(x => x.id === +el.dataset.i); if (!it) return;
    it.modo = el.value; it.precio = null; if (!it.descEditada) textosItem(it); else it.ud = el.value === 'pres' ? String(it.t.presentacion).split(/[ (]/)[0].toLowerCase() : it.t.unidad;
    pintarLineas(); pintarPrevia();
  }
  else if (el.dataset.estado) {
    const nro = el.dataset.estado, q = S.quotes.find(x => String(x['N° Propuesta']) === nro), antes = q['Estado'];
    q['Estado'] = el.value;
    api('status', { numero: nro, estado: el.value }).then(r => { if (r.ok === false) throw new Error(r.error || 'no se encontró'); pintar(); toast(`${nro}: ${el.value}`); })
      .catch(e => { q['Estado'] = antes; pintar(); toast('No se pudo cambiar el estado: ' + e.message, true); });
  }
});
document.addEventListener('click', ev => {
  const el = ev.target.closest('button, a'); if (!el) return;
  const d = el.dataset;
  if (d.cli) { usarCliente(S.clientes[+d.cli]); cerrarCombo(); }
  else if (d.tab) { S.tab = d.tab; pintar(); }
  else if (d.ir) { ev.preventDefault(); S.tab = d.ir; pintar(); }
  else if (d.add) { if (S.generada) return toast('Esta propuesta ya se generó. Empezá una nueva para cambiarla.', true); agregarItem(d.add); pintarLineas(); pintarPrevia(); }
  else if (d.del) { S.items = S.items.filter(x => x.id !== +d.del); pintarLineas(); pintarPrevia(); }
  else if (d.lista) { const it = S.items.find(x => x.id === +d.lista); it.precio = null; pintarLineas(); pintarPrevia(); }
  else if (d.pdf) verPDF(d.pdf);
  else if (d.acc === 'libre') { if (S.generada) return toast('Esta propuesta ya se generó. Empezá una nueva para cambiarla.', true); agregarLibre(); pintarLineas(); pintarPrevia(); const u = document.querySelectorAll('[data-f="desc"]'); u[u.length - 1].focus(); }
  else if (d.acc === 'generar') generar();
  else if (d.acc === 'reimprimir') imprimir(S.generada.snap, S.generada.numero);
  else if (d.acc === 'nueva') nuevaPropuesta();
  else if (d.acc === 'recargar') { S.quotes = null; pintar(); }
  else if (d.acc === 'excel') exportarExcel();
  else if (d.acc === 'cerrarModal') cerrarModal();
  else if (d.acc === 'imprimirModal') { const m = $('#modal'); imprimir(m._sn, m._nro); }
  else if (d.acc === 'guardarApi') guardarApi();
  else if (d.acc === 'dolarManual') cambiarDolar('setDolar');
  else if (d.acc === 'dolarBna') cambiarDolar('refreshDolar');
  else if (d.acc === 'recargarDatos') cargarDatos().then(() => { pintar(); toast('Datos actualizados.'); }).catch(e => toast('No se pudo leer el Sheet: ' + e.message, true));
});
document.addEventListener('keydown', ev => {
  const lista = $('#comboCli');
  if (ev.target.id === 'empresa' && lista) {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (lista.hidden) pintarCombo();
      const n = lista.querySelectorAll('.combo-op').length;
      if (!n) return;
      comboSel = (comboSel + (ev.key === 'ArrowDown' ? 1 : comboSel < 0 ? 0 : -1) + n) % n;
      pintarCombo(); const s = $('.combo-op.sel'); if (s) s.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (ev.key === 'Enter' && !lista.hidden && comboSel >= 0) { ev.preventDefault(); const s = $('.combo-op.sel'); if (s) { usarCliente(S.clientes[+s.dataset.cli]); cerrarCombo(); } return; }
    if (ev.key === 'Escape') { cerrarCombo(); return; }
  }
  if (ev.key === 'Escape') cerrarModal();
});
document.addEventListener('focusin', ev => { if (ev.target.id === 'empresa') { comboSel = -1; pintarCombo(); } });
document.addEventListener('focusout', ev => {
  if (ev.target.id !== 'empresa') return;
  cerrarCombo();
  // Si el nombre escrito es el de un cliente, completa los datos que falten.
  const c = S.clientes.find(x => clave(x.empresa) === clave(ev.target.value));
  if (c && !S.generada) usarCliente(c, true);
});
// Sin esto, el campo pierde el foco antes de que llegue el clic sobre la lista.
document.addEventListener('mousedown', ev => { if (ev.target.closest('#comboCli')) ev.preventDefault(); });
document.addEventListener('click', ev => { if (ev.target.id === 'empresa' && $('#comboCli').hidden) pintarCombo(); });

iniciar().catch(e => { document.body.classList.add('listo'); $('#vista').innerHTML = `<p>No se pudo iniciar el cotizador: ${esc(e.message)}. Abrilo desde un servidor web (GitHub Pages), no con doble clic sobre el archivo.</p>`; });
