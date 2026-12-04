import {
  MATRICES, CRITERIA, B_ASPECTS, PROFILE_FIELDS, LEVELS, SCALE_MIN, SCALE_MAX, OBS_REQUIRED_BELOW,
  GUIDE_TITLE, AUTHORS, SUPERVISOR, validateMatrix, unitNeedsObs,
} from '/shared.js';
import { $, $$, esc, toast, confirmDialog, debounce, fmtDate } from '/ui.js';

const app = $('#app');
const TOKEN_KEY = 'vg_token';
// Vista previa para las autoras (/vista): la misma app del jurado, con todas las matrices
// habilitadas y sin guardar nada en la base de datos.
const PREVIEW = /^\/vista\/?$/.test(location.pathname);

function store(k, v) { if (PREVIEW) return; try { v === undefined ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
function load(k) { try { return localStorage.getItem(k); } catch { return null; } }

let token = null;
let state = null;
let view = null;
let drafts = {}; // matrix -> data
let saveStatus = '';

// ---------- API ----------
async function api(path, opts = {}) {
  if (PREVIEW) return previewApi(path, opts);
  const res = await fetch(`/api/j/${encodeURIComponent(token)}${path}`, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Error de conexión'); e.data = data; e.status = res.status; throw e; }
  return data;
}

// Simula la API en memoria para la vista previa.
function previewApi(path, opts) {
  const clone = () => JSON.parse(JSON.stringify(state));
  if (path === '') return clone();
  if (path === '/profile') {
    state.profile = { ...opts.body, fecha: new Date().toISOString().slice(0, 10) };
    state.profile_at ||= new Date().toISOString();
    return clone();
  }
  const [, action, m] = path.split('/');
  if (action === 'answers') return { ok: true };
  if (action === 'submit') {
    const errors = validateMatrix(m, opts.body.data);
    if (errors.length) { const e = new Error('La matriz está incompleta.'); e.data = { errors }; throw e; }
    const t = new Date().toISOString();
    if (m === 'C') opts.body.data.declaration.fecha = t.slice(0, 10);
    state.answers[m] = { data: opts.body.data, status: 'submitted', updated_at: t, submitted_at: t };
    return clone();
  }
  return {};
}

function previewState() {
  return {
    id: 'vista', label: 'Vista previa', profile: null, profile_at: null,
    answers: {}, access: { A: true, B: true, C: true },
  };
}

async function bootPreview() {
  let ok = false;
  try {
    const t = localStorage.getItem('vg_admin');
    const r = t && await fetch('/api/admin/ping', { headers: { authorization: 'Bearer ' + t } });
    ok = !!r?.ok;
  } catch {}
  if (!ok) {
    app.innerHTML = `<div class="card" style="max-width:480px;margin:40px auto"><h1>Vista del jurado</h1>
      <div class="notice warn">Esta vista es solo para las autoras. Ingrese primero al panel y vuelva a abrir la vista desde allí.</div>
      <a class="btn primary" href="/admin">Ir al panel</a></div>`;
    return;
  }
  state = previewState();
  for (const m of ['A', 'B', 'C']) drafts[m] = m === 'C' ? { items: {}, comment: '', declaration: {} } : { units: {} };
  $('#who').textContent = 'Vista previa (autoras)';
  document.title = 'Vista del jurado · Vista previa';
  view = 'intro';
  render();
}

const PREVIEW_SCREENS = [
  ['intro', 'Presentación y perfil'], ['A', 'Matriz A'], ['waitB', 'Espera de la B'], ['B', 'Matriz B'], ['C', 'Matriz C y firma'], ['done', 'Pantalla final'],
];
function previewBar() {
  return `<div class="notice warn preview-bar">
    <b>Vista previa del jurado.</b> Así ven la app los jurados. Puede llenar y "enviar" para ver cada paso; nada se guarda y se borra al recargar.
    <div class="row" style="margin-top:8px;gap:6px">
      ${PREVIEW_SCREENS.map(([k, l]) => `<button type="button" class="btn sm ${view === k ? 'primary' : ''}" data-preview="${k}">${l}</button>`).join('')}
      <button type="button" class="btn sm" data-preview-reset>↺ Empezar de nuevo</button>
    </div>
  </div>`;
}

// ---------- Inicio ----------
function tokenFromUrl() {
  const m = location.pathname.match(/^\/j\/([A-Za-z0-9]+)/);
  return m ? m[1] : null;
}

async function boot() {
  if (PREVIEW) return bootPreview();
  token = tokenFromUrl() || load(TOKEN_KEY);
  if (!token) return renderAccess();
  try {
    state = await api('');
    store(TOKEN_KEY, token);
    if (!location.pathname.startsWith('/j/')) history.replaceState(null, '', `/j/${token}`);
  } catch (e) {
    if (e.status === 404) { store(TOKEN_KEY); return renderAccess(e.message); }
    app.innerHTML = `<div class="notice bad">No fue posible conectar: ${esc(e.message)}</div><button class="btn" onclick="location.reload()">Reintentar</button>`;
    return;
  }
  for (const m of ['A', 'B', 'C']) drafts[m] = pickDraft(m);
  $('#who').textContent = state.profile?.nombre || state.label || '';
  view = defaultView();
  render();
}

function pickDraft(m) {
  const server = state.answers[m];
  if (server?.status === 'submitted') return server.data;
  const local = parseJSON(load(`vg_draft_${token}_${m}`));
  if (local && (!server || (local._t || '') > (server.updated_at || ''))) return local.data;
  return server?.data || (m === 'C' ? { items: {}, comment: '', declaration: {} } : { units: {} });
}
const parseJSON = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

const submitted = (m) => state.answers[m]?.status === 'submitted';

function defaultView() {
  if (!state.profile_at) return 'intro';
  if (!submitted('A')) return 'A';
  if (!state.access.B) return 'waitB';
  if (!submitted('B')) return 'B';
  if (!submitted('C')) return 'C';
  return 'done';
}

function renderAccess(msg) {
  app.innerHTML = `
    <div class="card" style="max-width:480px;margin:40px auto">
      <h1>Acceso del juez experto</h1>
      ${msg ? `<div class="notice bad">${esc(msg)}</div>` : ''}
      <p>Ingrese con el enlace personal que le enviaron las autoras. Si lo tiene a mano, péguelo aquí:</p>
      <form id="accessForm">
        <div class="field"><input type="text" id="code" placeholder="https://…/j/código  o  código" autocomplete="off" required></div>
        <button class="btn primary block">Ingresar</button>
      </form>
    </div>`;
  $('#accessForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('#code').value.trim();
    const m = v.match(/\/j\/([A-Za-z0-9]+)/);
    const t = m ? m[1] : v.replace(/[^A-Za-z0-9]/g, '');
    if (t) location.href = `/j/${t}`;
  };
}

// ---------- Navegación ----------
function steps() {
  return [
    { key: 'intro', label: 'Perfil', done: !!state.profile_at, can: true },
    { key: 'A', label: 'Matriz A', done: submitted('A'), can: state.access.A },
    { key: 'B', label: 'Matriz B', done: submitted('B'), can: state.access.B || submitted('A') },
    { key: 'C', label: 'Matriz C', done: submitted('C'), can: state.access.C },
  ].map((s) => (PREVIEW ? { ...s, can: true } : s));
}

function stepsHtml() {
  const cur = view === 'waitB' ? 'B' : view === 'done' ? null : view;
  return `<nav class="steps" aria-label="Progreso">${steps().map((s, i) => `
    <div class="step ${s.done ? 'done' : ''} ${cur === s.key ? 'current' : ''} ${s.can ? 'clickable' : ''}" data-step="${s.key}" ${s.can ? 'role="button" tabindex="0"' : ''}>
      <span class="num">${s.done ? '✓' : i + 1}</span><span class="lbl">${s.label}</span>
    </div>`).join('')}</nav>`;
}

function go(v) {
  if (v === 'B' && !state.access.B) v = 'waitB';
  view = v;
  render();
  window.scrollTo({ top: 0 });
}

function render() {
  const body = {
    intro: renderIntro, A: () => renderMatrix('A'), B: () => renderMatrix('B'), C: renderC, waitB: renderWaitB, done: renderDone,
  }[view]();
  app.onclick = null;
  app.innerHTML = (PREVIEW ? previewBar() : '') + stepsHtml() + body;
  if (PREVIEW) {
    $$('[data-preview]').forEach((b) => (b.onclick = () => go(b.dataset.preview)));
    $('[data-preview-reset]').onclick = () => location.reload();
  }
  $$('.step.clickable').forEach((el) => {
    el.onclick = () => go(el.dataset.step);
    el.onkeydown = (e) => { if (e.key === 'Enter') go(el.dataset.step); };
  });
  bind[view]?.();
}
const bind = {};

// ---------- Presentación y perfil ----------
function scaleTable() {
  return `<div class="table-wrap"><table>
    <thead><tr><th class="n">Puntaje</th><th>Interpretación</th><th>Decisión sobre el contenido</th></tr></thead>
    <tbody>${LEVELS.map((l) => `<tr><td class="n">${l.min === l.max ? l.min : `${l.min}–${l.max}`}</td><td><span class="chip ${l.tone}">${l.name}</span></td><td>${l.decision}</td></tr>`).join('')}</tbody>
  </table></div>`;
}
function criteriaTable() {
  return `<div class="table-wrap"><table>
    <thead><tr><th>Criterio</th><th>Pregunta que debe responder</th></tr></thead>
    <tbody>${CRITERIA.map((c) => `<tr><td><b>${c.name}</b> (${c.short})</td><td>${c.q}</td></tr>`).join('')}</tbody>
  </table></div>`;
}

function renderIntro() {
  const p = state.profile || {};
  const locked = submitted('A');
  return `
  <div class="card">
    <h1>Guía de evaluación para jueces expertos</h1>
    <p>Muchas gracias por participar como juez experto en la validación de contenido de la <b>${esc(GUIDE_TITLE)}</b>, elaborada por ${esc(AUTHORS)}, bajo la supervisión de ${esc(SUPERVISOR)}.</p>
    <p>La guía propone un proceso ambulatorio de 11 sesiones semanales de 45 minutos para padres, madres y cuidadores de niños y niñas de 4 a 12 años que consultan al servicio de psicología. Su juicio permitirá determinar si el contenido es suficiente, claro, coherente, relevante y aplicable, y orientará los ajustes antes de su versión final.</p>
    <h3>Lo que se le solicita</h3>
    <ol>
      <li>Explorar la guía, incluidos los anexos.</li>
      <li>Diligenciar la ficha de perfil (abajo).</li>
      <li>Calificar cada unidad de las matrices A y B con los cinco criterios, en la escala de <b>1 a 10</b>, y responder la matriz C (Sí / No).</li>
      <li>Participar en la sesión de retroalimentación con las autoras, donde se conversarán sus observaciones y ajustes sugeridos.</li>
      <li>Firmar la declaración final.</li>
    </ol>
    <div class="notice"><b>Por etapas.</b> Primero se diligencia la Matriz A completa. Después de enviarla se realiza una sesión de retroalimentación con las autoras y luego se habilita la Matriz B. Al terminar la B se habilita la Matriz C. Sus respuestas se guardan automáticamente; puede cerrar y volver con el mismo enlace.</div>
    <p class="muted"><b>Confidencialidad.</b> La guía es un documento en desarrollo y no debe difundirse. Sus respuestas se usarán únicamente para el proceso de validación y se reportarán de forma agregada; su nombre aparecerá en los agradecimientos solo si usted lo autoriza. Tiempo estimado: 2 a 3 horas.</p>
  </div>
  <div class="card">
    <h2>Criterios de calificación</h2>
    <p>Cada fila de las matrices es una unidad de evaluación. Califique cada unidad con los cinco criterios siguientes (Escobar-Pérez y Cuervo-Martínez, 2008). La aplicabilidad es un criterio adicional, incorporado porque la guía es un protocolo de intervención para contextos de práctica y no un instrumento de medición.</p>
    ${criteriaTable()}
    <h2 style="margin-top:18px">Escala de valoración (1 a 10)</h2>
    ${scaleTable()}
    <p class="muted" style="margin-top:8px;font-size:13px"><i>Nota.</i> La escala de valoración y sus descriptores fueron establecidos por las autoras para orientar el juicio de los expertos, tomando como referencia recomendaciones metodológicas para la construcción y validación de escalas (Boateng et al., 2018).</p>
    <h3>Reglas para diligenciar</h3>
    <ul>
      <li>Evalúe de forma independiente; no consulte con otros jueces.</li>
      <li>Califique la unidad tal como está escrita. Los cambios que proponga se conversarán en la sesión de retroalimentación.</li>
    </ul>
  </div>
  <form class="card" id="profileForm">
    <h2>Ficha de perfil del experto</h2>
    <p class="muted">Esta información permite verificar que el panel cumple los criterios de selección definidos para la validación.</p>
    ${locked ? '<div class="notice">Su perfil quedó registrado con el envío de la Matriz A.</div>' : ''}
    <div class="grid grid-2" style="gap:0 16px">
    ${PROFILE_FIELDS.map((f) => `
      <div class="field">
        <label class="f" for="p_${f.key}">${esc(f.label)} ${f.required ? '<span class="req">*</span>' : ''}</label>
        <input id="p_${f.key}" name="${f.key}" type="${f.type || 'text'}" ${f.type === 'number' ? 'min="0" max="80" step="1" inputmode="numeric"' : ''} value="${esc(p[f.key] || '')}" ${f.required ? 'required' : ''} ${locked ? 'disabled' : ''}>
      </div>`).join('')}
      <div class="field"><label class="f">Fecha de diligenciamiento</label><input type="text" value="${esc(fmtDate(p.fecha || new Date().toISOString().slice(0, 10)))}" disabled></div>
    </div>
    ${locked ? `<button type="button" class="btn primary" data-go="${defaultView()}">Continuar</button>` : `<button class="btn primary">${state.profile_at ? 'Guardar y continuar' : 'Guardar perfil y comenzar la Matriz A'}</button>`}
  </form>`;
}
bind.intro = () => {
  const f = $('#profileForm');
  $$('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(f).entries());
    const btn = f.querySelector('button');
    btn.disabled = true;
    try {
      state = await api('/profile', { method: 'PUT', body });
      $('#who').textContent = state.profile?.nombre || '';
      toast('Perfil guardado');
      go(defaultView());
    } catch (err) {
      toast(err.message, 4000);
      btn.disabled = false;
    }
  };
};

// ---------- Matrices A y B ----------
function scoreBtns(m, uKey, cKey, val, ro) {
  let h = '';
  for (let i = SCALE_MIN; i <= SCALE_MAX; i++) {
    const tone = i <= 4 ? 'lo' : i < OBS_REQUIRED_BELOW ? 'mid' : '';
    h += `<button type="button" class="${val === i ? 'on ' + tone : ''}" data-score="${i}" data-u="${uKey}" data-c="${cKey}" aria-pressed="${val === i}" aria-label="${i}" ${ro ? 'disabled' : ''}>${i}</button>`;
  }
  return `<div class="score" role="group">${h}</div>`;
}

function unitHtml(m, u, idx, ro) {
  const a = drafts[m].units[u.key] || {};
  return `
  <section class="unit" id="u_${u.key}">
    <div class="unit-head"><h3>${idx + 1}. ${esc(u.name)}</h3><span class="chip unit-status" data-u="${u.key}"></span></div>
    ${CRITERIA.map((c) => `
      <div class="crit">
        <div class="crit-name">${c.name} <span class="q">${esc(c.q)}</span></div>
        ${scoreBtns(m, u.key, c.key, a[c.key], ro)}
        <div class="score-legend"><span>1 · No aprobado</span><span>10 · Aprobado</span></div>
      </div>`).join('')}
  </section>`;
}

function progressOf(m) {
  const units = MATRICES[m].units;
  let done = 0;
  for (const u of units) for (const c of CRITERIA) if (drafts[m].units[u.key]?.[c.key]) done++;
  return { done, total: units.length * CRITERIA.length };
}

function renderMatrix(m) {
  const M = MATRICES[m];
  const ro = submitted(m);
  if (!ro && !state.access[m]) return renderWaitB();
  const p = progressOf(m);
  return `
  <div class="card">
    <h1>${esc(M.title)}</h1>
    <p>${esc(M.desc)}</p>
    ${ro ? `<div class="notice">Matriz enviada el ${esc(fmtDate(state.answers[m].submitted_at, true))}. Esta es una vista de solo lectura de sus respuestas.</div>` : `<p class="muted" style="margin:0">Criterios: ${CRITERIA.map((c) => `<b>${c.short}</b> = ${c.name.toLowerCase()}`).join(', ')}.</p>`}
  </div>
  ${M.units.map((u, i) => unitHtml(m, u, i, ro)).join('')}
  ${ro ? `<div class="row"><button class="btn primary" data-go="${defaultView()}">Continuar</button></div>` : `
  <div class="sticky-actions"><div class="bar">
    <div class="progress"><div class="track"><div class="fill" id="pfill" style="width:${(p.done / p.total) * 100}%"></div></div>
      <div class="lbl"><span id="plbl">${p.done} de ${p.total} calificaciones</span> · <span class="save-state" id="saveState">${esc(saveStatus)}</span></div></div>
    <button class="btn primary" id="submitBtn">Enviar ${esc(M.short)}</button>
  </div></div>`}`;
}

function updateUnitUi(m, uKey) {
  const a = drafts[m].units[uKey] || {};
  const n = CRITERIA.filter((c) => a[c.key]).length;
  const chip = $(`.unit-status[data-u="${uKey}"]`);
  if (chip) {
    chip.className = 'chip unit-status ' + (n === CRITERIA.length ? 'good' : n ? 'warn' : '');
    chip.textContent = n === CRITERIA.length ? 'Completa' : `${n}/${CRITERIA.length}`;
  }
  const p = progressOf(m);
  if ($('#pfill')) { $('#pfill').style.width = `${(p.done / p.total) * 100}%`; $('#plbl').textContent = `${p.done} de ${p.total} calificaciones`; }
}

function setSave(s) { saveStatus = s; const el = $('#saveState'); if (el) el.textContent = s; }

const persist = debounce(async (m) => {
  store(`vg_draft_${token}_${m}`, JSON.stringify({ _t: new Date().toISOString(), data: drafts[m] }));
  setSave('Guardando…');
  try {
    await api(`/answers/${m}`, { method: 'PUT', body: { data: drafts[m] } });
    setSave('Guardado ✓');
  } catch (e) {
    setSave('Sin conexión: guardado en este dispositivo');
  }
}, 900);

function touched(m) {
  store(`vg_draft_${token}_${m}`, JSON.stringify({ _t: new Date().toISOString(), data: drafts[m] }));
  setSave('Cambios sin guardar…');
  persist(m);
}

function bindMatrix(m) {
  $$('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
  MATRICES[m].units.forEach((u) => updateUnitUi(m, u.key));
  if (submitted(m)) return;
  app.onclick = (e) => {
    const b = e.target.closest('[data-score]');
    if (!b || b.disabled) return;
    const { u, c } = b.dataset;
    const v = Number(b.dataset.score);
    const unit = (drafts[m].units[u] ||= {});
    unit[c] = v;
    const group = b.parentElement;
    $$('button', group).forEach((x) => { x.className = ''; x.setAttribute('aria-pressed', 'false'); });
    b.className = 'on ' + (v <= 4 ? 'lo' : v < OBS_REQUIRED_BELOW ? 'mid' : '');
    b.setAttribute('aria-pressed', 'true');
    $(`#u_${u}`).classList.remove('error');
    updateUnitUi(m, u);
    touched(m);
  };
  $$('.aspects').forEach((box) => (box.onchange = () => {
    (drafts[m].units[box.dataset.u] ||= {}).aspects = $$('input:checked', box).map((i) => i.value);
    touched(m);
  }));
  $('#submitBtn').onclick = () => submitMatrix(m);
}
bind.A = () => bindMatrix('A');
bind.B = () => bindMatrix('B');

async function submitMatrix(m) {
  const errors = validateMatrix(m, drafts[m]);
  $$('.unit.error').forEach((x) => x.classList.remove('error'));
  if (errors.length) {
    errors.forEach((e) => $(`#u_${e.unit}`)?.classList.add('error'));
    const first = $(`#u_${errors[0].unit}`) || $('#decl');
    first?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    await confirmDialog({ title: 'Faltan datos', body: `<div class="notice warn"><ul>${errors.map((e) => `<li>${esc(e.msg)}</li>`).join('')}</ul></div>`, ok: 'Entendido', cancel: '' });
    return;
  }
  const next = m === 'A' ? 'Después del envío se realizará la sesión de retroalimentación y luego se habilitará la Matriz B.' : m === 'B' ? 'Luego podrá diligenciar la Matriz C (evaluación global y concepto final).' : '';
  const ok = await confirmDialog({
    title: `¿Enviar ${MATRICES[m].short}?`,
    body: `<p>Una vez enviada, sus calificaciones quedan registradas como <b>calificación inicial</b> y no podrán modificarse.</p><p class="muted">${next}</p>`,
    ok: 'Enviar definitivamente',
  });
  if (!ok) return;
  persist.cancel();
  const btn = $('#submitBtn');
  if (btn) btn.disabled = true;
  try {
    state = await api(`/submit/${m}`, { method: 'POST', body: { data: drafts[m] } });
    store(`vg_draft_${token}_${m}`);
    drafts[m] = state.answers[m].data;
    toast(`${MATRICES[m].short} enviada. ¡Gracias!`);
    go(defaultView());
  } catch (e) {
    if (btn) btn.disabled = false;
    const list = e.data?.errors?.map((x) => `<li>${esc(x.msg)}</li>`).join('') || '';
    confirmDialog({ title: 'No se pudo enviar', body: `<div class="notice bad">${esc(e.message)}${list ? `<ul>${list}</ul>` : ''}</div>`, ok: 'Cerrar', cancel: '' });
  }
}

// ---------- Espera ----------
function renderWaitB() {
  return `
  <div class="card" style="text-align:center;padding:32px 18px">
    <div style="font-size:42px">⏳</div>
    <h1>Matriz A enviada</h1>
    <p>Gracias. La <b>Matriz B</b> se habilitará después de la sesión de retroalimentación con las autoras.</p>
    <p class="muted">Puede volver más tarde con su mismo enlace.</p>
    <div class="row" style="justify-content:center">
      <button class="btn primary" id="refresh">Verificar si ya está habilitada</button>
      <button class="btn" data-go="A">Ver mis respuestas de la Matriz A</button>
    </div>
  </div>`;
}
bind.waitB = () => {
  $$('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
  $('#refresh').onclick = async () => {
    state = await api('');
    if (state.access.B) { drafts.B = pickDraft('B'); toast('La Matriz B ya está habilitada'); go('B'); }
    else toast('Aún no está habilitada. Intente más tarde.');
  };
};

// ---------- Matriz C + declaración ----------
function renderC() {
  const ro = submitted('C');
  const d = drafts.C;
  d.items ||= {}; d.declaration ||= {};
  const decl = d.declaration;
  const M = MATRICES.C;
  return `
  <div class="card">
    <h1>${esc(M.title)}</h1>
    <p>${esc(M.desc)}</p>
    ${ro ? `<div class="notice">Matriz enviada el ${esc(fmtDate(state.answers.C.submitted_at, true))}.</div>` : ''}
  </div>
  ${M.items.map((it, i) => `
    <section class="unit" id="u_${it.key}">
      <div class="row" style="justify-content:space-between;align-items:center">
        <div style="flex:1 1 280px;font-weight:600">${i + 1}. ${esc(it.name)}</div>
        <div class="yn" style="flex:0 1 220px" data-item="${it.key}">
          <button type="button" class="si ${d.items[it.key] === 'SI' ? 'on' : ''}" data-v="SI" ${ro ? 'disabled' : ''}>Sí</button>
          <button type="button" class="no ${d.items[it.key] === 'NO' ? 'on' : ''}" data-v="NO" ${ro ? 'disabled' : ''}>No</button>
        </div>
      </div>
    </section>`).join('')}
  <div class="card">
    <label class="f" for="cComment">Comentario general sobre la guía (opcional)</label>
    <textarea id="cComment" ${ro ? 'readonly' : ''}>${esc(d.comment || '')}</textarea>
  </div>
  <div class="card" id="decl">
    <h2>Declaración, consentimiento y firma</h2>
    <label class="check"><input type="checkbox" data-decl="noConflict" ${decl.noConflict ? 'checked' : ''} ${ro ? 'disabled' : ''}><span>Declaro que no participé en la elaboración de la guía y no tengo conflicto de interés con sus autores. <span class="req">*</span></span></label>
    <label class="check"><input type="checkbox" data-decl="consent" ${decl.consent ? 'checked' : ''} ${ro ? 'disabled' : ''}><span>Acepto participar voluntariamente como juez experto y autorizo el uso agregado de mis calificaciones para el proceso de validación. <span class="req">*</span></span></label>
    <label class="check"><input type="checkbox" data-decl="acknowledgements" ${decl.acknowledgements ? 'checked' : ''} ${ro ? 'disabled' : ''}><span>Autorizo que mi nombre aparezca en los agradecimientos del trabajo.</span></label>
    <div class="grid grid-2" style="gap:0 16px;margin-top:12px">
      <div class="field"><label class="f" for="dNombre">Nombre <span class="req">*</span></label><input id="dNombre" type="text" data-decl-t="nombre" value="${esc(decl.nombre ?? state.profile?.nombre ?? '')}" ${ro ? 'disabled' : ''}></div>
      <div class="field"><label class="f" for="dDoc">Documento de identidad <span class="req">*</span></label><input id="dDoc" type="text" data-decl-t="documento" value="${esc(decl.documento || '')}" ${ro ? 'disabled' : ''}></div>
    </div>
    <label class="f">Firma <span class="req">*</span></label>
    ${ro ? `<img class="sig-img" src="${esc(decl.firma)}" alt="Firma">` : `
      <div class="sig-wrap"><canvas id="sig" aria-label="Recuadro para firmar"></canvas></div>
      <div class="row" style="justify-content:space-between;margin-top:6px"><small>Firme con el dedo o el mouse dentro del recuadro.</small><button type="button" class="btn sm" id="sigClear">Borrar firma</button></div>`}
    <div class="field" style="margin-top:12px"><label class="f">Fecha</label><input type="text" value="${esc(fmtDate(decl.fecha || new Date().toISOString().slice(0, 10)))}" disabled></div>
  </div>
  ${ro ? '' : `<div class="sticky-actions"><div class="bar"><span class="save-state" id="saveState" style="flex:1">${esc(saveStatus)}</span><button class="btn primary" id="submitBtn">Enviar Matriz C y finalizar</button></div></div>`}`;
}
bind.C = () => {
  if (submitted('C')) return;
  const d = drafts.C;
  if (d.declaration.nombre == null && state.profile?.nombre) d.declaration.nombre = state.profile.nombre;
  $$('.yn').forEach((g) => (g.onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    d.items[g.dataset.item] = b.dataset.v;
    $$('button', g).forEach((x) => x.classList.toggle('on', x === b));
    $(`#u_${g.dataset.item}`).classList.remove('error');
    touched('C');
  }));
  $('#cComment').oninput = (e) => { d.comment = e.target.value; touched('C'); };
  $$('[data-decl]').forEach((c) => (c.onchange = () => { d.declaration[c.dataset.decl] = c.checked; touched('C'); }));
  $$('[data-decl-t]').forEach((c) => (c.oninput = () => { d.declaration[c.dataset.declT] = c.value; touched('C'); }));
  setupSignature($('#sig'), d.declaration.firma, (url) => { d.declaration.firma = url; touched('C'); });
  $('#submitBtn').onclick = () => submitMatrix('C');
};

function setupSignature(canvas, initial, onChange) {
  const ctx = canvas.getContext('2d');
  let drawing = false, dirty = !!initial, last = null;
  const size = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = r.width * dpr; canvas.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    if (initial) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, r.width, r.height); img.src = initial; }
  };
  size();
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.onpointerdown = (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); };
  canvas.onpointermove = (e) => {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last = p; dirty = true;
  };
  const end = () => {
    if (!drawing) return;
    drawing = false;
    if (dirty) { initial = canvas.toDataURL('image/png'); onChange(initial); }
  };
  canvas.onpointerup = end; canvas.onpointercancel = end; canvas.onpointerleave = end;
  $('#sigClear').onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; initial = ''; onChange(''); };
}

// ---------- Final ----------
function renderDone() {
  return `
  <div class="card" style="text-align:center;padding:32px 18px">
    <div style="font-size:42px">🎉</div>
    <h1>¡Evaluación completada!</h1>
    <p>Muchas gracias por su tiempo y su criterio profesional. Sus respuestas de las matrices A, B y C quedaron registradas.</p>
    <p class="muted">Atentamente,<br>${esc(AUTHORS)}</p>
    <div class="row" style="justify-content:center">
      <button class="btn" data-go="A">Ver Matriz A</button>
      <button class="btn" data-go="B">Ver Matriz B</button>
      <button class="btn" data-go="C">Ver Matriz C</button>
    </div>
  </div>`;
}
bind.done = () => $$('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));

window.addEventListener('beforeunload', (e) => {
  if (/Cambios sin guardar|Guardando/.test(saveStatus)) { e.preventDefault(); e.returnValue = ''; }
});

boot();
