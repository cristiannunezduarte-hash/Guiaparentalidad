import {
  MATRICES, CRITERIA, B_ASPECTS, PROFILE_FIELDS, LEVELS, CONCEPTS, SCALE_MIN, SCALE_MAX, OBS_REQUIRED_BELOW,
  GUIDE_TITLE, AUTHORS, SUPERVISOR, levelFor, conceptFor, mean, sd, aiken,
} from '/shared.js';
import { $, $$, esc, nl2br, toast, confirmDialog, fmt, fmtDate } from '/ui.js';

const app = $('#app');
const KEY = 'vg_admin';
let token = (() => { try { return localStorage.getItem(KEY); } catch { return null; } })();
let raw = null;
let J = []; // jurados con datos combinados
const ui = { mode: 'ini', rmatrix: 'A' };

const ASPECT_NAME = Object.fromEntries(B_ASPECTS.map((a) => [a.key, a.name]));
const isNum = (x) => typeof x === 'number' && !Number.isNaN(x);

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch('/api/admin' + path, {
    method: opts.method || 'GET',
    headers: { authorization: 'Bearer ' + (token || ''), ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') { logout(); throw new Error('Sesión expirada'); }
  if (!res.ok) throw new Error(data.error || 'Error de conexión');
  return data;
}

function logout() {
  token = null;
  try { localStorage.removeItem(KEY); } catch {}
  renderLogin();
}

function renderLogin(msg = '') {
  $('#tabs').classList.add('hidden'); $('#reload').classList.add('hidden'); $('#logout').classList.add('hidden');
  app.innerHTML = `
  <form class="card" id="login" style="max-width:400px;margin:48px auto">
    <h1>Ingreso de autoras</h1>
    ${msg ? `<div class="notice bad">${esc(msg)}</div>` : ''}
    <div class="field"><label class="f" for="pw">Contraseña</label><input type="password" id="pw" autocomplete="current-password" required></div>
    <button class="btn primary block">Ingresar</button>
  </form>`;
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/login', { method: 'POST', body: { password: $('#pw').value } });
      token = r.token;
      try { localStorage.setItem(KEY, token); } catch {}
      start();
    } catch (err) { renderLogin(err.message); }
  };
}

// ---------- Modelo ----------
async function loadData() {
  raw = await api('/data');
  J = raw.jurors.map((j) => {
    const answers = {};
    for (const a of raw.answers.filter((x) => x.juror_id === j.id)) answers[a.matrix] = a;
    const rev = { A: {}, B: {} };
    for (const r of raw.revisions.filter((x) => x.juror_id === j.id)) (rev[r.matrix] ||= {})[r.unit_key] = { ...r.data, updated_at: r.updated_at };
    return { ...j, answers, rev, name: j.profile?.nombre || j.label || '(sin nombre)' };
  });
}

const sub = (j, m) => j.answers[m]?.status === 'submitted';
const jurorsWith = (m) => J.filter((j) => sub(j, m));

// Calificaciones de un jurado en una unidad. mode: 'ini' = inicial; 'post' = después de la retroalimentación.
function scoresOf(j, m, uKey, mode) {
  if (!sub(j, m)) return null;
  const ini = j.answers[m].data?.units?.[uKey] || {};
  if (mode === 'post') {
    const r = j.rev[m]?.[uKey];
    if (r?.changes === 'SI' && r.scores) return r.scores;
  }
  return ini;
}
function allScores(j, mats, mode) {
  const out = [];
  for (const m of mats) if (sub(j, m)) for (const u of MATRICES[m].units) { const s = scoresOf(j, m, u.key, mode); for (const c of CRITERIA) if (isNum(s?.[c.key])) out.push(s[c.key]); }
  return out;
}
const jurorMean = (j, mats, mode) => mean(allScores(j, mats, mode));
function jurorConcept(j, mode) {
  const mats = ['A', 'B'].filter((m) => sub(j, m));
  const mu = jurorMean(j, mats, mode);
  return { mean: mu, concept: conceptFor(mu), partial: mats.length < 2, mats };
}
function generalConcept(mode, mats = ['A', 'B']) {
  const vals = J.flatMap((j) => allScores(j, mats, mode));
  const mu = mean(vals);
  const nJ = J.filter((j) => mats.some((m) => sub(j, m))).length;
  const complete = J.filter((j) => mats.every((m) => sub(j, m))).length;
  return { mean: mu, concept: conceptFor(mu), n: nJ, complete, V: aiken(vals) };
}
function unitStats(m, uKey, mode) {
  const js = jurorsWith(m);
  const per = {};
  const all = [];
  for (const c of CRITERIA) {
    const r = js.map((j) => scoresOf(j, m, uKey, mode)?.[c.key]).filter(isNum);
    per[c.key] = { mean: mean(r), sd: sd(r), aiken: aiken(r), n: r.length };
    all.push(...r);
  }
  return { per, mean: mean(all), sd: sd(all), aiken: aiken(all), n: js.length };
}
function criterionStats(m, cKey, mode) {
  const r = jurorsWith(m).flatMap((j) => MATRICES[m].units.map((u) => scoresOf(j, m, u.key, mode)?.[cKey])).filter(isNum);
  return { mean: mean(r), aiken: aiken(r) };
}
const aspectsTxt = (r) => (r?.aspects?.length ? r.aspects.map((x) => ASPECT_NAME[x] || x).join(', ') : '');
const lowScore = (sc) => CRITERIA.some((c) => isNum(sc?.[c.key]) && sc[c.key] < OBS_REQUIRED_BELOW);
function changedCount(j, m) { return Object.entries(j.rev[m] || {}).filter(([k, r]) => k !== '_general' && r.changes === 'SI').length; }
function reviewedCount(j, m) { return Object.entries(j.rev[m] || {}).filter(([k, r]) => k !== '_general' && (r.changes || r.note)).length; }

// ---------- Componentes ----------
const chip = (txt, tone = '') => `<span class="chip ${tone}">${esc(txt)}</span>`;
const levelChip = (mu) => { const l = levelFor(mu); return l ? chip(l.name, l.tone) : '—'; };
const conceptBox = (title, c, extra = '') => `
  <div class="concept ${c?.concept?.tone || ''}">
    <div class="t">${esc(title)}</div>
    <div class="c">${c?.concept ? esc(c.concept.name) : 'Sin datos aún'}</div>
    <div class="muted" style="font-size:13px">${c?.mean != null ? `Promedio ${fmt(c.mean)} / 10` : ''}${extra}</div>
  </div>`;

function cmp(ini, post, mode, d = 2) {
  if (mode === 'ini') return fmt(ini, d);
  if (mode === 'post') return fmt(post, d);
  const delta = isNum(ini) && isNum(post) ? post - ini : 0;
  if (Math.abs(delta) < 1e-9) return fmt(ini, d);
  return `${fmt(ini, d)} → <b>${fmt(post, d)}</b>${Math.abs(delta) > 1e-9 ? ` <span class="${delta > 0 ? 'delta-up' : 'delta-down'}">${delta > 0 ? '+' : ''}${fmt(delta, d)}</span>` : ''}`;
}
const aikenTxt = (a) => (a ? `${fmt(a.V)} <small>[${fmt(a.lo)}–${fmt(a.hi)}]</small>` : '—');

function statusA(j) {
  const a = j.answers.A;
  if (a?.status === 'submitted') return chip('Enviada', 'good');
  if (a) return chip('En curso', 'warn');
  return j.profile_at ? chip('Sin iniciar') : chip('Sin perfil');
}
function statusB(j) {
  const b = j.answers.B;
  if (b?.status === 'submitted') return chip('Enviada', 'good');
  if (b) return chip('En curso', 'warn');
  if (!sub(j, 'A')) return chip('Pendiente A');
  return j.b_unlocked || raw.settings.auto_unlock_b ? chip('Habilitada', 'brand') : chip('Bloqueada', 'bad');
}
function statusC(j) {
  const c = j.answers.C;
  if (c?.status === 'submitted') return chip('Enviada', 'good');
  if (c) return chip('En curso', 'warn');
  return sub(j, 'B') ? chip('Habilitada', 'brand') : chip('Pendiente B');
}
const linkFor = (j) => `${location.origin}/j/${j.token}`;

// ---------- Navegación ----------
function route() {
  const [tab, a, b] = (location.hash.slice(1) || 'panel').split('/');
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === (tab === 'jurado' ? 'retro' : tab)));
  const views = { panel: viewPanel, resultados: () => viewResults(a || 'A'), retro: viewRetroList, jurado: () => viewJuror(a, b), reporte: () => viewReport(a) };
  (views[tab] || viewPanel)();
}
async function refresh(silent) {
  try { await loadData(); route(); if (!silent) toast('Datos actualizados'); } catch (e) { toast(e.message); }
}
async function start() {
  $('#tabs').classList.remove('hidden'); $('#reload').classList.remove('hidden'); $('#logout').classList.remove('hidden');
  app.innerHTML = '<p class="muted">Cargando datos…</p>';
  try { await loadData(); } catch (e) { if (token) app.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
  route();
}
$$('.tab[data-tab]').forEach((t) => (t.onclick = () => { location.hash = t.dataset.tab; }));
$('#reload').onclick = () => refresh();
$('#logout').onclick = logout;
window.addEventListener('hashchange', () => { route(); window.scrollTo({ top: 0 }); });

// ---------- Vista: jurados ----------
function viewPanel() {
  const n = J.length;
  const cnt = (m) => J.filter((j) => sub(j, m)).length;
  const gi = generalConcept('ini'), gp = generalConcept('post');
  const pendingB = J.filter((j) => sub(j, 'A') && !j.b_unlocked && !raw.settings.auto_unlock_b).length;
  app.innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="v">${n}</div><div class="l">Jurados registrados</div></div>
    <div class="kpi"><div class="v">${J.filter((j) => j.profile_at).length}</div><div class="l">Con perfil diligenciado</div></div>
    <div class="kpi"><div class="v">${cnt('A')}<small>/${n}</small></div><div class="l">Matriz A enviada</div></div>
    <div class="kpi"><div class="v">${cnt('B')}<small>/${n}</small></div><div class="l">Matriz B enviada</div></div>
    <div class="kpi"><div class="v">${cnt('C')}<small>/${n}</small></div><div class="l">Matriz C enviada</div></div>
  </div>
  <div class="grid grid-2" style="margin-bottom:16px">
    ${conceptBox('Concepto final general · inicial', gi, gi.n ? ` · ${gi.n} jurado(s)${gi.complete < gi.n ? `, ${gi.complete} con A y B` : ''}` : '')}
    ${conceptBox('Concepto final general · post-retroalimentación', gp, gp.n ? ` · ${gp.n} jurado(s)` : '')}
  </div>
  <div class="grid grid-2">
    <form class="card" id="newJ">
      <h2>Agregar jurado</h2>
      <p class="muted" style="font-size:14px">Se genera un enlace personal. El jurado diligencia su ficha de perfil al ingresar.</p>
      <div class="field"><label class="f" for="nj_label">Nombre (referencia)</label><input id="nj_label" type="text" required placeholder="Ej.: Dra. María Pérez"></div>
      <div class="field"><label class="f" for="nj_email">Correo (opcional)</label><input id="nj_email" type="email"></div>
      <button class="btn primary">Crear enlace</button>
      <div id="newLink"></div>
    </form>
    <div class="card">
      <h2>Avance entre matrices</h2>
      <p style="font-size:14px">Cada jurado usa <b>un único enlace</b>. El sistema detecta cuándo envió completa la Matriz A; la B se abre cuando ustedes la habilitan (después de la retroalimentación). La C se abre sola al enviar la B.</p>
      <label class="check"><input type="checkbox" id="autoB" ${raw.settings.auto_unlock_b ? 'checked' : ''}><span>Habilitar la Matriz B automáticamente al enviar la A (sin esperar retroalimentación)</span></label>
      <button class="btn" id="unlockAll" ${pendingB ? '' : 'disabled'}>Habilitar Matriz B a todos los que ya enviaron A (${pendingB})</button>
    </div>
  </div>
  <div class="card">
    <h2>Jurados</h2>
    ${n ? `<div class="table-wrap"><table>
      <thead><tr><th>Jurado</th><th>Profesión</th><th>Matriz A</th><th>Matriz B</th><th>Matriz C</th><th>Concepto (inicial → post)</th><th>Acciones</th></tr></thead>
      <tbody>${J.map((j) => {
        const ci = jurorConcept(j, 'ini'), cp = jurorConcept(j, 'post');
        const canToggle = sub(j, 'A') && !j.answers.B && !raw.settings.auto_unlock_b;
        return `<tr>
          <td><a href="#jurado/${j.id}"><b>${esc(j.name)}</b></a>${j.profile?.nombre && j.label && j.label !== j.profile.nombre ? `<br><small>${esc(j.label)}</small>` : ''}${j.email ? `<br><small>${esc(j.email)}</small>` : ''}</td>
          <td>${esc(j.profile?.profesion || '—')}</td>
          <td>${statusA(j)}</td>
          <td>${statusB(j)}${canToggle ? `<br><button class="btn sm" data-unlock="${j.id}" data-v="${j.b_unlocked ? 0 : 1}" style="margin-top:4px">${j.b_unlocked ? 'Bloquear' : 'Habilitar B'}</button>` : ''}</td>
          <td>${statusC(j)}</td>
          <td>${ci.concept ? `${chip(ci.concept.name, ci.concept.tone)}${cp.concept && cp.concept.key !== ci.concept.key ? ` → ${chip(cp.concept.name, cp.concept.tone)}` : ''}<br><small>${fmt(ci.mean)}${Math.abs((cp.mean ?? 0) - (ci.mean ?? 0)) > 1e-9 ? ` → ${fmt(cp.mean)}` : ''}${ci.partial ? ' · solo A' : ''}</small>` : '—'}</td>
          <td><div class="row" style="gap:6px;flex-wrap:nowrap">
            <a class="btn sm" href="#jurado/${j.id}">Ver</a>
            <button class="btn sm" data-copy="${j.id}">Copiar enlace</button>
            <button class="btn sm danger" data-del="${j.id}" title="Eliminar">✕</button>
          </div></td>
        </tr>`;
      }).join('')}</tbody></table></div>` : '<p class="muted">Aún no hay jurados. Agregue el primero.</p>'}
  </div>
  <div class="card danger-zone">
    <h2>Zona de pruebas: reiniciar todo</h2>
    <p style="font-size:14px">Borra <b>todas</b> las calificaciones, la retroalimentación y los contadores para empezar de cero. Úselo solo durante las pruebas, <b>nunca</b> cuando ya se estén recogiendo los datos reales. No se puede deshacer.</p>
    <button class="btn btn-danger" id="resetAll">Reiniciar todos los datos</button>
  </div>`;

  $('#newJ').onsubmit = async (e) => {
    e.preventDefault();
    const r = await api('/jurors', { method: 'POST', body: { label: $('#nj_label').value, email: $('#nj_email').value } });
    await loadData();
    const j = J.find((x) => x.id === r.id);
    viewPanel();
    $('#newLink').innerHTML = shareBox(j);
    bindShare();
  };
  $('#resetAll').onclick = resetAll;
  $('#autoB').onchange = async (e) => { await api('/settings', { method: 'PUT', body: { auto_unlock_b: e.target.checked } }); refresh(true); };
  $('#unlockAll').onclick = async () => {
    if (!(await confirmDialog({ title: 'Habilitar Matriz B', body: `<p>Se habilitará la Matriz B a ${pendingB} jurado(s) que ya enviaron la Matriz A.</p>` }))) return;
    await api('/unlock-b-all', { method: 'POST' });
    refresh();
  };
  $$('[data-unlock]').forEach((b) => (b.onclick = async () => { await api('/jurors/' + b.dataset.unlock, { method: 'PATCH', body: { b_unlocked: b.dataset.v === '1' } }); refresh(true); }));
  $$('[data-copy]').forEach((b) => (b.onclick = () => copy(linkFor(J.find((j) => j.id === b.dataset.copy)))));
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    const j = J.find((x) => x.id === b.dataset.del);
    const ok = await confirmDialog({ title: 'Eliminar jurado', body: `<p>Se eliminará <b>${esc(j.name)}</b> con <b>todas</b> sus respuestas y notas de retroalimentación. Esta acción no se puede deshacer.</p>`, ok: 'Eliminar', danger: true });
    if (!ok) return;
    await api('/jurors/' + j.id, { method: 'DELETE' });
    refresh();
  }));
}

async function resetAll() {
  const dlg = $('#dlg');
  const totalAnswers = raw.answers.filter((a) => a.status === 'submitted').length;
  dlg.innerHTML = `<form id="resetForm" method="dialog">
    <h3 style="color:var(--bad)">⚠ Reiniciar todos los datos</h3>
    <div class="notice bad">Se borrarán <b>${totalAnswers} matriz(es) enviadas</b>, todos los borradores y toda la retroalimentación de ${J.length} jurado(s). <b>No se puede deshacer.</b></div>
    <p style="font-size:14px">Si tiene datos que quiera conservar, descargue antes el respaldo en <a href="#reporte" id="goBackup">Reporte / Exportar</a>.</p>
    <label class="check"><input type="checkbox" id="rsKeep"><span>Conservar los jurados y sus enlaces (solo borrar perfiles y respuestas)</span></label>
    <div class="field"><label class="f" for="rsPw">Contraseña del panel</label><input type="password" id="rsPw" autocomplete="current-password" required></div>
    <div class="field"><label class="f" for="rsTxt">Escriba <b>REINICIAR</b> para confirmar</label><input type="text" id="rsTxt" autocomplete="off" required></div>
    <div class="row" style="justify-content:flex-end">
      <button type="button" class="btn" id="rsCancel">Cancelar</button>
      <button type="submit" class="btn btn-danger" id="rsGo" disabled>Borrar todo definitivamente</button>
    </div></form>`;
  dlg.onclick = null;
  dlg.showModal();
  const go = $('#rsGo');
  $('#rsTxt').oninput = (e) => { go.disabled = e.target.value.trim() !== 'REINICIAR'; };
  $('#rsCancel').onclick = () => dlg.close();
  $('#goBackup').onclick = () => dlg.close();
  $('#resetForm').onsubmit = async (e) => {
    e.preventDefault();
    go.disabled = true;
    try {
      await api('/reset', { method: 'POST', body: { password: $('#rsPw').value, confirm: $('#rsTxt').value.trim(), keepJurors: $('#rsKeep').checked } });
      dlg.close();
      await refresh(true);
      toast('Todos los datos fueron reiniciados');
    } catch (err) { toast(err.message, 4000); go.disabled = false; }
  };
}

function shareBox(j) {
  const msg = `Hola. Le comparto su enlace personal para la validación de la Guía de Parentalidad Positiva: ${linkFor(j)}`;
  return `<div class="notice" style="margin-top:12px">
    <b>Enlace de ${esc(j.name)}</b><div class="link-box" style="margin:6px 0">${esc(linkFor(j))}</div>
    <div class="row">
      <button type="button" class="btn sm" data-copylink="${esc(linkFor(j))}">Copiar</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">WhatsApp</a>
      ${j.email ? `<a class="btn sm" href="mailto:${esc(j.email)}?subject=${encodeURIComponent('Validación por jueces expertos')}&body=${encodeURIComponent(msg)}">Correo</a>` : ''}
    </div></div>`;
}
function bindShare() { $$('[data-copylink]').forEach((b) => (b.onclick = () => copy(b.dataset.copylink))); }
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Enlace copiado'); }
  catch { prompt('Copie el enlace:', text); }
}

// ---------- Vista: resultados ----------
function modeSeg() {
  return `<div class="seg" id="modeSeg" role="group" aria-label="Calificación">
    <button data-mode="ini" class="${ui.mode === 'ini' ? 'on' : ''}">Inicial</button>
    <button data-mode="post" class="${ui.mode === 'post' ? 'on' : ''}">Post-retro</button>
    <button data-mode="cmp" class="${ui.mode === 'cmp' ? 'on' : ''}">Comparar</button>
  </div>`;
}
function bindMode() { $$('#modeSeg [data-mode]').forEach((b) => (b.onclick = () => { ui.mode = b.dataset.mode; route(); })); }

function viewResults(sec) {
  const subtabs = [['A', 'Matriz A'], ['B', 'Matriz B'], ['C', 'Matriz C'], ['concepto', 'Concepto final']];
  let body = '';
  if (sec === 'A' || sec === 'B') body = resultsAB(sec);
  else if (sec === 'C') body = resultsC();
  else body = resultsConcept();
  app.innerHTML = `
    <div class="row" style="justify-content:space-between;margin-bottom:14px">
      <div class="tabs">${subtabs.map(([k, l]) => `<a class="tab ${sec === k ? 'on' : ''}" href="#resultados/${k}" style="text-decoration:none">${l}</a>`).join('')}</div>
      ${sec !== 'C' ? modeSeg() : ''}
    </div>${body}`;
  bindMode();
}

function resultsAB(m) {
  const M = MATRICES[m];
  const js = jurorsWith(m);
  const mode = ui.mode;
  if (!js.length) return `<div class="card"><h2>${esc(M.title)}</h2><p class="muted">Ningún jurado ha enviado esta matriz todavía.</p></div>`;
  const S = (u, md) => unitStats(m, u.key, md);
  const rows = M.units.map((u) => {
    const i = S(u, 'ini'), p = S(u, 'post');
    const show = mode === 'post' ? p : i;
    return `<tr>
      <td>${esc(u.name)}</td>
      ${CRITERIA.map((c) => `<td class="n">${cmp(i.per[c.key].mean, p.per[c.key].mean, mode)}</td>`).join('')}
      <td class="n"><b>${cmp(i.mean, p.mean, mode)}</b></td>
      <td class="n">${fmt(show.sd)}</td>
      <td class="n">${mode === 'cmp' ? `${fmt(i.aiken?.V)} → <b>${fmt(p.aiken?.V)}</b>` : aikenTxt(show.aiken)}</td>
      <td>${mode === 'cmp' ? `${levelChip(i.mean)}${levelFor(p.mean)?.name !== levelFor(i.mean)?.name ? ` → ${levelChip(p.mean)}` : ''}` : levelChip(show.mean)}</td>
    </tr>`;
  }).join('');
  const gI = generalConcept('ini', [m]), gP = generalConcept('post', [m]);
  const foot = `<tr><td>Promedio por criterio</td>${CRITERIA.map((c) => `<td class="n">${cmp(criterionStats(m, c.key, 'ini').mean, criterionStats(m, c.key, 'post').mean, mode)}</td>`).join('')}
    <td class="n">${cmp(gI.mean, gP.mean, mode)}</td><td></td><td class="n">${mode === 'cmp' ? `${fmt(gI.V?.V)} → ${fmt(gP.V?.V)}` : fmt((mode === 'post' ? gP : gI).V?.V)}</td><td></td></tr>`;

  const mdV = mode === 'post' ? 'post' : 'ini';
  const vTable = `<div class="table-wrap"><table>
    <thead><tr><th>Unidad</th>${CRITERIA.map((c) => `<th class="n">${c.name}</th>`).join('')}</tr></thead>
    <tbody>${M.units.map((u) => { const s = S(u, mdV); return `<tr><td>${esc(u.name)}</td>${CRITERIA.map((c) => `<td class="n">${aikenTxt(s.per[c.key].aiken)}</td>`).join('')}</tr>`; }).join('')}</tbody>
  </table></div>`;

  const byJ = `<div class="table-wrap"><table>
    <thead><tr><th>Jurado</th>${M.units.map((u, i) => `<th class="n" title="${esc(u.name)}">${m}${i + 1}</th>`).join('')}<th class="n">Promedio</th><th>Unidades ajustadas</th></tr></thead>
    <tbody>${js.map((j) => `<tr><td><a href="#jurado/${j.id}">${esc(j.name)}</a></td>
      ${M.units.map((u) => `<td class="n">${cmp(mean(CRITERIA.map((c) => scoresOf(j, m, u.key, 'ini')?.[c.key])), mean(CRITERIA.map((c) => scoresOf(j, m, u.key, 'post')?.[c.key])), mode, 1)}</td>`).join('')}
      <td class="n"><b>${cmp(jurorMean(j, [m], 'ini'), jurorMean(j, [m], 'post'), mode)}</b></td>
      <td>${changedCount(j, m) ? chip(`${changedCount(j, m)} con nueva calificación`, 'brand') : '<small class="muted">—</small>'}</td></tr>`).join('')}</tbody>
  </table></div>
  <p class="muted" style="font-size:13px;margin-top:6px">${M.units.map((u, i) => `<b>${m}${i + 1}</b> ${esc(u.name)}`).join(' · ')}</p>`;

  const obs = M.units.map((u, i) => {
    const items = js.map((j) => {
      const a = j.answers[m].data.units?.[u.key] || {};
      const r = j.rev[m]?.[u.key];
      if (!r?.note && !r?.obs) return '';
      return `<li><b>${esc(j.name)}:</b> ${r?.note ? nl2br(r.note) : '<span class="muted">(sin observación)</span>'}
        ${r?.aspects?.length ? `<br>${r.aspects.map((x) => chip(ASPECT_NAME[x] || x)).join(' ')}` : ''}
        ${r?.changes === 'SI' && r.obs ? `<br><span class="chip brand">Obs. post</span> ${nl2br(r.obs)}` : ''}</li>`;
    }).join('');
    return items ? `<h3>${m}${i + 1}. ${esc(u.name)}</h3><ul class="obs-list">${items}</ul>` : '';
  }).join('');

  return `
  <div class="grid grid-2" style="margin-bottom:16px">
    ${conceptBox(`${M.short} · inicial`, gI, ` · ${gI.n} jurado(s)`)}
    ${conceptBox(`${M.short} · post-retroalimentación`, gP)}
  </div>
  <div class="card">
    <h2>Promedio por unidad y criterio</h2>
    <p class="muted" style="font-size:13px">n = ${js.length} jurado(s). DE = desviación estándar entre jurados. V de Aiken con IC 95 % (método score de Penfield y Giacobbi). ${mode === 'cmp' ? 'Formato: inicial → post-retroalimentación.' : ''}</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Unidad</th>${CRITERIA.map((c) => `<th class="n" title="${c.name}">${c.short}</th>`).join('')}<th class="n">Promedio</th><th class="n">DE</th><th class="n">V de Aiken</th><th>Nivel</th></tr></thead>
      <tbody>${rows}</tbody><tfoot>${foot}</tfoot>
    </table></div>
  </div>
  <div class="card"><h2>V de Aiken por unidad y criterio ${mode === 'cmp' ? '(post-retro)' : ''}</h2>${vTable}</div>
  <div class="card"><h2>Promedio por jurado</h2>${byJ}</div>
  <div class="card"><h2>Observaciones registradas en la retroalimentación</h2>${obs || '<p class="muted">Sin observaciones.</p>'}</div>`;
}

function cStats() {
  const js = jurorsWith('C');
  return MATRICES.C.items.map((it) => {
    const si = js.filter((j) => j.answers.C.data.items?.[it.key] === 'SI').length;
    const no = js.filter((j) => j.answers.C.data.items?.[it.key] === 'NO').length;
    return { it, si, no, n: si + no, pct: si + no ? si / (si + no) : null };
  });
}
function resultsC() {
  const js = jurorsWith('C');
  if (!js.length) return `<div class="card"><h2>${esc(MATRICES.C.title)}</h2><p class="muted">Ningún jurado ha enviado esta matriz todavía.</p></div>`;
  const st = cStats();
  return `
  <div class="card">
    <h2>${esc(MATRICES.C.title)}</h2>
    <p class="muted" style="font-size:13px">Resultados independientes; no intervienen en el concepto final. n = ${js.length}.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Aspecto global</th><th class="n">Sí</th><th class="n">No</th><th>% de acuerdo (Sí)</th></tr></thead>
      <tbody>${st.map((s) => `<tr><td>${esc(s.it.name)}</td><td class="n">${s.si}</td><td class="n">${s.no}</td>
        <td><div class="bar-cell"><span class="b"><i style="width:${(s.pct || 0) * 100}%"></i></span><span>${s.pct == null ? '—' : fmt(s.pct * 100, 0) + ' %'}</span></div></td></tr>`).join('')}</tbody>
    </table></div>
  </div>
  <div class="card"><h2>Respuestas por jurado</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Aspecto</th>${js.map((j) => `<th class="n">${esc(j.name)}</th>`).join('')}</tr></thead>
      <tbody>${MATRICES.C.items.map((it, i) => `<tr><td>C${i + 1}. ${esc(it.name)}</td>${js.map((j) => { const v = j.answers.C.data.items?.[it.key]; return `<td class="n">${v === 'SI' ? chip('Sí', 'good') : v === 'NO' ? chip('No', 'bad') : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody>
    </table></div>
  </div>
  <div class="card"><h2>Comentarios generales</h2><ul class="obs-list">${js.filter((j) => j.answers.C.data.comment).map((j) => `<li><b>${esc(j.name)}:</b> ${nl2br(j.answers.C.data.comment)}</li>`).join('') || '<li class="muted">Sin comentarios.</li>'}</ul></div>`;
}

function conceptRulesTable() {
  return `<div class="table-wrap"><table><thead><tr><th>Concepto final</th><th>Regla (promedio de todas las calificaciones de A y B)</th></tr></thead>
    <tbody>${CONCEPTS.map((c) => `<tr><td>${chip(c.name, c.tone)}</td><td>${esc(c.rule)}</td></tr>`).join('')}</tbody></table></div>`;
}
function resultsConcept() {
  const mode = ui.mode;
  const gi = generalConcept('ini'), gp = generalConcept('post');
  const rows = J.filter((j) => sub(j, 'A')).map((j) => {
    const ci = jurorConcept(j, 'ini'), cp = jurorConcept(j, 'post');
    const conc = (c) => (c.concept ? chip(c.concept.name, c.concept.tone) : '—');
    return `<tr><td><a href="#jurado/${j.id}">${esc(j.name)}</a>${ci.partial ? ' <small class="muted">(solo A)</small>' : ''}</td>
      <td class="n">${cmp(jurorMean(j, ['A'], 'ini'), jurorMean(j, ['A'], 'post'), mode)}</td>
      <td class="n">${sub(j, 'B') ? cmp(jurorMean(j, ['B'], 'ini'), jurorMean(j, ['B'], 'post'), mode) : '—'}</td>
      <td class="n"><b>${cmp(ci.mean, cp.mean, mode)}</b></td>
      <td>${mode === 'ini' ? conc(ci) : mode === 'post' ? conc(cp) : `${conc(ci)}${cp.concept?.key !== ci.concept?.key ? ` → ${conc(cp)}` : ' <small class="muted">(sin cambio)</small>'}`}</td></tr>`;
  }).join('');
  return `
  <div class="grid grid-2" style="margin-bottom:16px">
    ${conceptBox('Concepto final general · inicial', gi, gi.n ? ` · V de Aiken ${fmt(gi.V?.V)}` : '')}
    ${conceptBox('Concepto final general · post-retroalimentación', gp, gp.n ? ` · V de Aiken ${fmt(gp.V?.V)}` : '')}
  </div>
  <div class="card"><h2>Concepto por jurado</h2>
    ${rows ? `<div class="table-wrap"><table><thead><tr><th>Jurado</th><th class="n">Prom. A</th><th class="n">Prom. B</th><th class="n">Prom. A+B</th><th>Concepto</th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td>General</td><td class="n">${cmp(generalConcept('ini', ['A']).mean, generalConcept('post', ['A']).mean, mode)}</td><td class="n">${cmp(generalConcept('ini', ['B']).mean, generalConcept('post', ['B']).mean, mode)}</td><td class="n">${cmp(gi.mean, gp.mean, mode)}</td><td></td></tr></tfoot></table></div>` : '<p class="muted">Sin datos.</p>'}
  </div>
  <div class="card"><h2>Cómo se calcula</h2>
    <p style="font-size:14px">Se promedian todas las calificaciones (5 criterios × unidades) de las matrices A y B enviadas. La Matriz C no interviene. La versión <b>post-retroalimentación</b> usa la nueva calificación cuando el jurado decidió cambiarla y la inicial en los demás casos; la calificación inicial nunca se borra.</p>
    ${conceptRulesTable()}
  </div>`;
}

// ---------- Vista: retroalimentación ----------
function viewRetroList() {
  const rowsFor = (m) => J.filter((j) => sub(j, m)).map((j) => {
    const done = reviewedCount(j, m), total = MATRICES[m].units.length;
    return `<tr><td><b>${esc(j.name)}</b></td><td>${chip(`${done}/${total} unidades revisadas`, done === total ? 'good' : done ? 'warn' : '')}</td>
      <td>${changedCount(j, m)}</td><td><a class="btn sm primary" href="#jurado/${j.id}/${m}">Abrir retroalimentación ${m}</a></td></tr>`;
  }).join('');
  app.innerHTML = `
  <div class="notice">Espacio privado de las autoras: el jurado no ve esta sección. Registre las observaciones y los ajustes que sugiere el jurado por cada unidad y, si decide cambiar la calificación, márquelo para habilitar la nueva calificación. <b>La calificación inicial nunca se modifica.</b></div>
  ${['A', 'B'].map((m) => `<div class="card"><h2>${esc(MATRICES[m].title)}</h2>
    ${rowsFor(m) ? `<div class="table-wrap"><table><thead><tr><th>Jurado</th><th>Avance</th><th>Unidades con nueva calificación</th><th></th></tr></thead><tbody>${rowsFor(m)}</tbody></table></div>` : '<p class="muted">Ningún jurado ha enviado esta matriz todavía.</p>'}
  </div>`).join('')}`;
}

// ---------- Vista: detalle de jurado + retroalimentación ----------
function scoreTable(j, m, uKey) {
  const ini = scoresOf(j, m, uKey, 'ini') || {};
  const r = j.rev[m]?.[uKey];
  const post = r?.changes === 'SI' ? r.scores : null;
  return `<div class="table-wrap"><table>
    <thead><tr><th></th>${CRITERIA.map((c) => `<th class="n" title="${c.name}">${c.short}</th>`).join('')}<th class="n">Prom.</th></tr></thead>
    <tbody>
      <tr><td>Inicial</td>${CRITERIA.map((c) => `<td class="n">${ini[c.key] ?? '—'}</td>`).join('')}<td class="n"><b>${fmt(mean(CRITERIA.map((c) => ini[c.key])))}</b></td></tr>
      ${post ? `<tr><td>Post-retro</td>${CRITERIA.map((c) => { const d = post[c.key] - ini[c.key]; return `<td class="n"><b>${post[c.key]}</b>${d ? ` <span class="${d > 0 ? 'delta-up' : 'delta-down'}">${d > 0 ? '+' : ''}${d}</span>` : ''}</td>`; }).join('')}<td class="n"><b>${fmt(mean(CRITERIA.map((c) => post[c.key])))}</b></td></tr>` : ''}
    </tbody></table></div>`;
}

function retroForm(j, m, u) {
  const r = j.rev[m]?.[u.key] || {};
  const ini = scoresOf(j, m, u.key, 'ini') || {};
  const sc = r.scores || ini;
  return `<form class="retro" data-retro="${u.key}">
    <label class="f">Observaciones y ajuste sugerido (registradas por las autoras)</label>
    ${m === 'B' ? `<div class="aspects"><span class="muted" style="font-size:13px;align-self:center">La observación se refiere a:</span>${B_ASPECTS.map((x) => `
      <label><input type="checkbox" name="aspects" value="${x.key}" ${(r.aspects || []).includes(x.key) ? 'checked' : ''}> ${x.name}</label>`).join('')}</div>` : ''}
    <textarea name="note" placeholder="Lo que el jurado señala y los ajustes que sugiere para esta unidad…">${esc(r.note || '')}</textarea>
    <div style="margin:10px 0 4px;font-weight:600;font-size:14px">¿El jurado decide cambiar la calificación?</div>
    <div class="row">
      <label class="check" style="margin:0"><input type="radio" name="changes" value="NO" ${r.changes === 'NO' ? 'checked' : ''}><span>No, la mantiene</span></label>
      <label class="check" style="margin:0"><input type="radio" name="changes" value="SI" ${r.changes === 'SI' ? 'checked' : ''}><span>Sí, asigna nueva calificación</span></label>
    </div>
    <div class="newscore ${r.changes === 'SI' ? '' : 'hidden'}">
      <div class="retro-scores">${CRITERIA.map((c) => `<div><label for="rs_${u.key}_${c.key}">${c.name}</label>
        <select id="rs_${u.key}_${c.key}" name="s_${c.key}">${Array.from({ length: SCALE_MAX - SCALE_MIN + 1 }, (_, i) => i + SCALE_MIN).map((v) => `<option value="${v}" ${sc[c.key] === v ? 'selected' : ''}>${v}${ini[c.key] === v ? ' (inicial)' : ''}</option>`).join('')}</select></div>`).join('')}</div>
      <label class="f">Observación posterior (opcional)</label>
      <textarea name="obs" placeholder="Observación / ajuste acordado con la nueva calificación…">${esc(r.obs || '')}</textarea>
    </div>
    <div class="row" style="margin-top:8px"><button class="btn primary sm">Guardar retroalimentación</button>
      <small class="muted">${r.updated_at ? 'Guardado ' + esc(fmtDate(r.updated_at, true)) : 'Sin registrar'}</small></div>
  </form>`;
}

function viewJuror(id, focus) {
  const j = J.find((x) => x.id === id);
  if (!j) { app.innerHTML = '<div class="notice bad">Jurado no encontrado.</div><a class="btn" href="#panel">Volver</a>'; return; }
  const ci = jurorConcept(j, 'ini'), cp = jurorConcept(j, 'post');
  const p = j.profile || {};
  const matrixSection = (m) => {
    const M = MATRICES[m];
    if (!sub(j, m)) return `<div class="card" id="sec${m}"><h2>${esc(M.title)}</h2><p class="muted">${j.answers[m] ? 'El jurado está diligenciando esta matriz (borrador).' : 'Aún no diligenciada.'}</p></div>`;
    const gen = j.rev[m]?._general || {};
    return `<div class="card" id="sec${m}">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(M.title)}</h2><small class="muted">Enviada ${esc(fmtDate(j.answers[m].submitted_at, true))}</small></div>
      <p class="muted" style="font-size:13px">Promedio inicial ${fmt(jurorMean(j, [m], 'ini'))} · post-retro ${fmt(jurorMean(j, [m], 'post'))} · ${reviewedCount(j, m)}/${M.units.length} unidades revisadas</p>
      ${M.units.map((u, i) => {
        const a = j.answers[m].data.units?.[u.key] || {};
        return `<div class="unit avoid-break" id="r_${m}_${u.key}">
          <div class="unit-head"><h3>${m}${i + 1}. ${esc(u.name)}</h3>${(() => { const r = j.rev[m]?.[u.key]; return r?.changes === 'SI' ? chip('Calificación cambiada', 'brand') : r?.changes === 'NO' ? chip('Mantiene calificación') : r?.note ? chip('Con nota') : chip('Pendiente', 'warn'); })()}</div>
          ${scoreTable(j, m, u.key)}
          ${lowScore(a) ? `<div style="margin-top:8px">${chip(`Prioritaria: calificación menor a ${OBS_REQUIRED_BELOW}`, 'bad')}</div>` : ''}
          ${retroForm(j, m, u)}
        </div>`;
      }).join('')}
      <form class="retro" data-retro="_general">
        <label class="f">Notas generales de la sesión de retroalimentación (${M.short})</label>
        <textarea name="note">${esc(gen.note || '')}</textarea>
        <div class="row" style="margin-top:8px"><button class="btn primary sm">Guardar notas generales</button><small class="muted">${gen.updated_at ? 'Guardado ' + esc(fmtDate(gen.updated_at, true)) : ''}</small></div>
      </form>
    </div>`;
  };
  const C = j.answers.C;
  const d = C?.data?.declaration || {};
  app.innerHTML = `
  <div class="row no-print" style="margin-bottom:12px"><a class="btn sm" href="#retro">← Volver</a><div class="spacer"></div>
    <a class="btn sm" href="#reporte/${j.id}">Reporte individual (PDF)</a></div>
  <div class="card">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h1 style="margin-bottom:4px">${esc(j.name)}</h1><div class="row" style="gap:6px">A ${statusA(j)} B ${statusB(j)} C ${statusC(j)}</div></div>
      <div class="row">${sub(j, 'A') && !j.answers.B && !raw.settings.auto_unlock_b ? `<button class="btn ${j.b_unlocked ? '' : 'primary'}" id="toggleB">${j.b_unlocked ? 'Bloquear Matriz B' : 'Habilitar Matriz B'}</button>` : ''}
        <button class="btn" id="copyLink">Copiar enlace</button></div>
    </div>
    <div class="grid grid-2" style="margin-top:14px">
      ${conceptBox('Concepto inicial', ci, ci.partial && ci.mean != null ? ' · parcial (solo A)' : '')}
      ${conceptBox('Concepto post-retroalimentación', cp)}
    </div>
  </div>
  <div class="card"><h2>Ficha de perfil</h2>
    ${j.profile ? `<div class="table-wrap"><table><tbody>${PROFILE_FIELDS.map((f) => `<tr><th style="width:40%;white-space:normal">${esc(f.label)}</th><td>${esc(p[f.key] || '—')}</td></tr>`).join('')}
      <tr><th>Fecha de diligenciamiento</th><td>${esc(fmtDate(p.fecha))}</td></tr></tbody></table></div>` : '<p class="muted">El jurado aún no ha diligenciado su perfil.</p>'}
  </div>
  ${matrixSection('A')}
  ${matrixSection('B')}
  <div class="card" id="secC"><h2>${esc(MATRICES.C.title)}</h2>
    ${sub(j, 'C') ? `<div class="table-wrap"><table><tbody>${MATRICES.C.items.map((it, i) => { const v = C.data.items?.[it.key]; return `<tr><td>C${i + 1}. ${esc(it.name)}</td><td class="n">${v === 'SI' ? chip('Sí', 'good') : chip('No', 'bad')}</td></tr>`; }).join('')}</tbody></table></div>
      ${C.data.comment ? `<p style="margin-top:10px"><b>Comentario general:</b> ${nl2br(C.data.comment)}</p>` : ''}
      <h3 style="margin-top:16px">Declaración y firma</h3>
      <ul style="font-size:14px"><li>Sin conflicto de interés: <b>${d.noConflict ? 'Sí' : 'No'}</b></li><li>Consentimiento de participación: <b>${d.consent ? 'Sí' : 'No'}</b></li><li>Autoriza nombre en agradecimientos: <b>${d.acknowledgements ? 'Sí' : 'No'}</b></li></ul>
      <p style="font-size:14px">${esc(d.nombre)} · Documento ${esc(d.documento)} · ${esc(fmtDate(d.fecha))}</p>
      ${d.firma ? `<img class="sig-img" src="${esc(d.firma)}" alt="Firma">` : ''}` : `<p class="muted">${C ? 'En curso.' : 'Aún no diligenciada.'}</p>`}
  </div>`;

  $('#copyLink').onclick = () => copy(linkFor(j));
  const tb = $('#toggleB');
  if (tb) tb.onclick = async () => { await api('/jurors/' + j.id, { method: 'PATCH', body: { b_unlocked: !j.b_unlocked } }); await loadData(); viewJuror(id); toast(j.b_unlocked ? 'Matriz B bloqueada' : 'Matriz B habilitada'); };

  $$('form[data-retro]').forEach((f) => {
    const m = f.closest('[id^=sec]').id.slice(3);
    f.onchange = (e) => {
      if (e.target.name === 'changes') f.querySelector('.newscore').classList.toggle('hidden', e.target.value !== 'SI');
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const data = { note: fd.get('note') || '', changes: fd.get('changes') || null, aspects: fd.getAll('aspects') };
      if (data.changes === 'SI') {
        data.scores = Object.fromEntries(CRITERIA.map((c) => [c.key, Number(fd.get('s_' + c.key))]));
        data.obs = fd.get('obs') || '';
      }
      const btn = f.querySelector('button');
      btn.disabled = true;
      try {
        await api('/revisions', { method: 'PUT', body: { juror_id: j.id, matrix: m, unit_key: f.dataset.retro, data } });
        const y = window.scrollY;
        await loadData();
        viewJuror(id);
        window.scrollTo({ top: y });
        toast('Retroalimentación guardada; concepto recalculado');
      } catch (err) { toast(err.message, 4000); btn.disabled = false; }
    };
  });
  if (focus) $('#sec' + focus)?.scrollIntoView({ block: 'start' });
}

// ---------- Vista: reporte ----------
function rtable(head, rows, foot = '') {
  return `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table>`;
}
const lvl = (mu) => levelFor(mu)?.name || '—';

function reportMatrixSummary(m) {
  const M = MATRICES[m];
  const js = jurorsWith(m);
  if (!js.length) return `<p>Ningún jurado ha enviado la ${M.short}.</p>`;
  const tableFor = (mode) => rtable(
    ['Unidad', ...CRITERIA.map((c) => c.short), 'Promedio', 'DE', 'V de Aiken [IC 95 %]', 'Nivel'],
    M.units.map((u, i) => { const s = unitStats(m, u.key, mode); return `<tr><td>${m}${i + 1}. ${esc(u.name)}</td>${CRITERIA.map((c) => `<td class="n">${fmt(s.per[c.key].mean)}</td>`).join('')}<td class="n"><b>${fmt(s.mean)}</b></td><td class="n">${fmt(s.sd)}</td><td class="n">${aikenTxt(s.aiken)}</td><td>${lvl(s.mean)}</td></tr>`; }),
    `<tr><td>Total</td>${CRITERIA.map((c) => `<td class="n">${fmt(criterionStats(m, c.key, mode).mean)}</td>`).join('')}<td class="n">${fmt(generalConcept(mode, [m]).mean)}</td><td></td><td class="n">${aikenTxt(generalConcept(mode, [m]).V)}</td><td>${lvl(generalConcept(mode, [m]).mean)}</td></tr>`
  );
  const cmpTable = rtable(['Unidad', 'Promedio inicial', 'Promedio post-retro', 'Diferencia', 'V inicial', 'V post-retro', 'Nivel inicial', 'Nivel post-retro'],
    M.units.map((u, i) => { const a = unitStats(m, u.key, 'ini'), b = unitStats(m, u.key, 'post'); return `<tr><td>${m}${i + 1}. ${esc(u.name)}</td><td class="n">${fmt(a.mean)}</td><td class="n">${fmt(b.mean)}</td><td class="n">${fmt(b.mean - a.mean)}</td><td class="n">${fmt(a.aiken?.V)}</td><td class="n">${fmt(b.aiken?.V)}</td><td>${lvl(a.mean)}</td><td>${lvl(b.mean)}</td></tr>`; }));
  return `<p>n = ${js.length} jurado(s). S = suficiencia, C = claridad, Co = coherencia, R = relevancia, A = aplicabilidad.</p>
    <h3>Calificación inicial</h3>${tableFor('ini')}
    <h3>Calificación posterior a la retroalimentación</h3>${tableFor('post')}
    <h3>Comparación antes y después</h3>${cmpTable}`;
}

function reportJurorBlock(j) {
  const p = j.profile || {};
  const mat = (m) => {
    if (!sub(j, m)) return `<p><i>${MATRICES[m].short} no enviada.</i></p>`;
    const M = MATRICES[m];
    const gen = j.rev[m]?._general;
    return `<h3>${esc(M.title)}</h3>
      <p class="note">Enviada el ${esc(fmtDate(j.answers[m].submitted_at, true))}.</p>
      ${rtable(['Unidad', 'Momento', ...CRITERIA.map((c) => c.short), 'Prom.', 'Observaciones y ajuste sugerido'],
        M.units.flatMap((u, i) => {
          const a = j.answers[m].data.units?.[u.key] || {};
          const r = j.rev[m]?.[u.key];
          const aspects = aspectsTxt(r) ? ` <i>[${aspectsTxt(r)}]</i>` : '';
          const rowIni = `<tr><td rowspan="${r?.changes === 'SI' ? 2 : 1}">${m}${i + 1}. ${esc(u.name)}</td><td>Inicial</td>${CRITERIA.map((c) => `<td class="n">${a[c.key] ?? '—'}</td>`).join('')}<td class="n">${fmt(mean(CRITERIA.map((c) => a[c.key])))}</td>
            <td>${r?.note ? nl2br(r.note) + aspects : '—'}${r?.changes ? `<br><b>¿Cambia la calificación?</b> ${r.changes === 'SI' ? 'Sí' : 'No'}` : ''}</td></tr>`;
          const rowPost = r?.changes === 'SI' ? `<tr><td>Post-retro</td>${CRITERIA.map((c) => `<td class="n"><b>${r.scores[c.key]}</b></td>`).join('')}<td class="n"><b>${fmt(mean(CRITERIA.map((c) => r.scores[c.key])))}</b></td><td>${r.obs ? nl2br(r.obs) : '—'}</td></tr>` : '';
          return [rowIni + rowPost];
        }))}
      ${gen?.note ? `<p><b>Notas generales de la retroalimentación:</b> ${nl2br(gen.note)}</p>` : ''}`;
  };
  const ci = jurorConcept(j, 'ini'), cp = jurorConcept(j, 'post');
  const C = j.answers.C, d = C?.data?.declaration || {};
  return `<section class="juror-block">
    <h2>Jurado: ${esc(j.name)}</h2>
    ${rtable(['Dato', 'Respuesta'], [...PROFILE_FIELDS.map((f) => `<tr><td>${esc(f.label)}</td><td>${esc(p[f.key] || '—')}</td></tr>`), `<tr><td>Fecha de diligenciamiento</td><td>${esc(fmtDate(p.fecha))}</td></tr>`])}
    <p><b>Concepto final inicial:</b> ${esc(ci.concept?.name || '—')} (promedio ${fmt(ci.mean)}${ci.partial ? ', solo Matriz A' : ''}).<br>
       <b>Concepto final post-retroalimentación:</b> ${esc(cp.concept?.name || '—')} (promedio ${fmt(cp.mean)}).</p>
    ${mat('A')}${mat('B')}
    <h3>${esc(MATRICES.C.title)}</h3>
    ${sub(j, 'C') ? rtable(['Aspecto global', 'Respuesta'], MATRICES.C.items.map((it) => `<tr><td>${esc(it.name)}</td><td class="n">${C.data.items?.[it.key] === 'SI' ? 'Sí' : 'No'}</td></tr>`)) + (C.data.comment ? `<p><b>Comentario general:</b> ${nl2br(C.data.comment)}</p>` : '') : '<p><i>No enviada.</i></p>'}
    ${sub(j, 'C') ? `<h3>Declaración, consentimiento y firma</h3>
      <p>☑ No participó en la elaboración de la guía ni tiene conflicto de interés: <b>${d.noConflict ? 'Sí' : 'No'}</b><br>
      ☑ Acepta participar y autoriza el uso agregado de sus calificaciones: <b>${d.consent ? 'Sí' : 'No'}</b><br>
      ☑ Autoriza su nombre en los agradecimientos: <b>${d.acknowledgements ? 'Sí' : 'No'}</b></p>
      <p>Nombre: ${esc(d.nombre)} · Documento de identidad: ${esc(d.documento)} · Fecha: ${esc(fmtDate(d.fecha))}</p>
      ${d.firma ? `<img class="sig-img" src="${esc(d.firma)}" alt="Firma">` : ''}` : ''}
  </section>`;
}

function buildReport(jid) {
  const only = jid ? J.filter((j) => j.id === jid) : J;
  const gi = generalConcept('ini'), gp = generalConcept('post');
  const cs = cStats();
  const head = `
    <h1>Informe de validación de contenido por jueces expertos</h1>
    <p style="text-align:center">${esc(GUIDE_TITLE)}<br>Autoras: ${esc(AUTHORS)} · Supervisión: ${esc(SUPERVISOR)}<br><span class="note">Generado el ${esc(fmtDate(new Date().toISOString(), true))}</span></p>`;
  if (jid) return head + only.map(reportJurorBlock).join('');
  return `${head}
    <h2>1. Método de calificación</h2>
    <p>Cada unidad de las matrices A (componentes generales) y B (sesiones) fue calificada en cinco criterios (suficiencia, claridad, coherencia, relevancia y aplicabilidad; Escobar-Pérez y Cuervo-Martínez, 2008) en una escala de ${SCALE_MIN} a ${SCALE_MAX}. La Matriz C (evaluación global) se respondió con Sí/No. Las observaciones y ajustes sugeridos de cada jurado fueron registrados por las autoras durante la sesión de retroalimentación.</p>
    ${rtable(['Puntaje', 'Interpretación', 'Decisión sobre el contenido'], LEVELS.map((l) => `<tr><td class="n">${l.min === l.max ? l.min : `${l.min}–${l.max}`}</td><td>${l.name}</td><td>${l.decision}</td></tr>`))}
    <p>El concepto final se calculó con el promedio de todas las calificaciones de las matrices A y B (la Matriz C no interviene):</p>
    ${rtable(['Concepto final', 'Regla'], CONCEPTS.map((c) => `<tr><td>${c.name}</td><td>${esc(c.rule)}</td></tr>`))}
    <p>Se reporta además la V de Aiken, V = Σ(x − ${SCALE_MIN}) / [n(${SCALE_MAX} − ${SCALE_MIN})], con intervalo de confianza del 95 % por el método score (Penfield y Giacobbi, 2004). Tras la Matriz A se realizó una sesión de retroalimentación con cada jurado; cuando el jurado decidió cambiar su calificación se registró una calificación posterior, conservando la calificación inicial para su comparación.</p>
    <h2>2. Panel de expertos</h2>
    ${rtable(['Nombre', 'Profesión', 'Posgrado', 'Institución', 'Años de experiencia', 'Fecha'], J.map((j) => { const p = j.profile || {}; return `<tr><td>${esc(j.name)}</td><td>${esc(p.profesion || '—')}</td><td>${esc(p.posgrado || '—')}</td><td>${esc(p.institucion || '—')}</td><td class="n">${esc(p.experiencia || '—')}</td><td>${esc(fmtDate(p.fecha))}</td></tr>`; }))}
    <h2>3. Resultados Matriz A: componentes generales</h2>${reportMatrixSummary('A')}
    <h2>4. Resultados Matriz B: evaluación por sesión</h2>${reportMatrixSummary('B')}
    <h2>5. Resultados Matriz C: evaluación global</h2>
    ${jurorsWith('C').length ? rtable(['Aspecto global', 'Sí', 'No', '% Sí'], cs.map((s) => `<tr><td>${esc(s.it.name)}</td><td class="n">${s.si}</td><td class="n">${s.no}</td><td class="n">${s.pct == null ? '—' : fmt(s.pct * 100, 0) + ' %'}</td></tr>`)) : '<p>Ningún jurado ha enviado la Matriz C.</p>'}
    <h2>6. Concepto final</h2>
    ${rtable(['Jurado', 'Prom. A inicial', 'Prom. A post', 'Prom. B inicial', 'Prom. B post', 'Concepto inicial', 'Concepto post-retroalimentación'],
      J.filter((j) => sub(j, 'A')).map((j) => { const ci = jurorConcept(j, 'ini'), cp = jurorConcept(j, 'post'); return `<tr><td>${esc(j.name)}</td><td class="n">${fmt(jurorMean(j, ['A'], 'ini'))}</td><td class="n">${fmt(jurorMean(j, ['A'], 'post'))}</td><td class="n">${fmt(jurorMean(j, ['B'], 'ini'))}</td><td class="n">${fmt(jurorMean(j, ['B'], 'post'))}</td><td>${esc(ci.concept?.name || '—')}${ci.partial ? ' (solo A)' : ''}</td><td>${esc(cp.concept?.name || '—')}</td></tr>`; }),
      `<tr><td>General</td><td class="n">${fmt(generalConcept('ini', ['A']).mean)}</td><td class="n">${fmt(generalConcept('post', ['A']).mean)}</td><td class="n">${fmt(generalConcept('ini', ['B']).mean)}</td><td class="n">${fmt(generalConcept('post', ['B']).mean)}</td><td>${esc(gi.concept?.name || '—')} (${fmt(gi.mean)})</td><td>${esc(gp.concept?.name || '—')} (${fmt(gp.mean)})</td></tr>`)}
    <p><b>Concepto final general inicial:</b> ${esc(gi.concept?.name || '—')} (promedio ${fmt(gi.mean)}; V de Aiken ${fmt(gi.V?.V)}).<br>
    <b>Concepto final general post-retroalimentación:</b> ${esc(gp.concept?.name || '—')} (promedio ${fmt(gp.mean)}; V de Aiken ${fmt(gp.V?.V)}).</p>
    <h2>7. Anexo: respuestas detalladas por jurado</h2>
    <p>Las páginas siguientes presentan, para cada jurado, la ficha de perfil, las calificaciones y observaciones iniciales, la retroalimentación registrada y las calificaciones posteriores.</p>
    ${only.map(reportJurorBlock).join('')}`;
}

function viewReport(jid) {
  const j = jid && J.find((x) => x.id === jid);
  const html = buildReport(j ? jid : null);
  app.innerHTML = `
    <div class="page-actions no-print">
      ${j ? `<a class="btn sm" href="#jurado/${j.id}">← Volver al jurado</a>` : ''}
      <button class="btn primary" id="print">Imprimir / Guardar como PDF</button>
      <button class="btn" id="dlDoc">Descargar Word (.doc)</button>
      ${j ? '' : `<button class="btn" id="dlCsv">Descargar datos (CSV / Excel)</button><button class="btn" id="dlJson">Respaldo completo (JSON)</button>`}
    </div>
    <div class="notice no-print">Para PDF: pulse “Imprimir / Guardar como PDF” y elija <b>Guardar como PDF</b> como destino. ${j ? '' : 'Para un jurado específico use “Reporte individual” desde su ficha.'}</div>
    <div class="card report" id="report">${html}</div>`;
  $('#print').onclick = () => window.print();
  $('#dlDoc').onclick = () => {
    const css = `body{font-family:'Times New Roman',serif;font-size:12pt}table{border-collapse:collapse;width:100%;margin:6px 0 12px}th,td{border:1px solid #666;padding:4px 6px;font-size:10pt;vertical-align:top}th{background:#eee}h1{font-size:16pt;text-align:center}h2{font-size:13.5pt}h3{font-size:12pt}.n{text-align:center}.juror-block{page-break-before:always}img{max-height:70px}`;
    const doc = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>${css}</style></head><body>${$('#report').innerHTML}</body></html>`;
    download(new Blob(['﻿', doc], { type: 'application/msword' }), `informe-validacion${j ? '-' + slug(j.name) : ''}.doc`);
  };
  if (!j) {
    $('#dlCsv').onclick = () => download(new Blob(['﻿' + buildCsv()], { type: 'text/csv;charset=utf-8' }), 'datos-validacion.csv');
    $('#dlJson').onclick = () => download(new Blob([JSON.stringify(raw, null, 2)], { type: 'application/json' }), `respaldo-validacion-${new Date().toISOString().slice(0, 10)}.json`);
  }
}

const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function buildCsv() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Jurado', 'Profesión', 'Matriz', 'Código', 'Unidad', 'Criterio', 'Calificación inicial', '¿Cambió?', 'Calificación post-retro', 'Observaciones y ajuste sugerido', 'Aspectos (B)', 'Observación post-retro']];
  for (const j of J) for (const m of ['A', 'B']) {
    if (!sub(j, m)) continue;
    MATRICES[m].units.forEach((u, i) => {
      const a = j.answers[m].data.units?.[u.key] || {};
      const r = j.rev[m]?.[u.key] || {};
      const post = scoresOf(j, m, u.key, 'post');
      for (const c of CRITERIA) rows.push([j.name, j.profile?.profesion, m, `${m}${i + 1}`, u.name, c.name, a[c.key], r.changes === 'SI' ? 'Sí' : r.changes === 'NO' ? 'No' : '', post?.[c.key], r.note, aspectsTxt(r), r.obs]);
    });
  }
  for (const j of J) if (sub(j, 'C')) MATRICES.C.items.forEach((it, i) => rows.push([j.name, j.profile?.profesion, 'C', `C${i + 1}`, it.name, 'Sí/No', j.answers.C.data.items?.[it.key] === 'SI' ? 'Sí' : 'No', '', '', i === 0 ? j.answers.C.data.comment : '', '', '']));
  return rows.map((r) => r.map(q).join(';')).join('\r\n');
}

// ---------- Inicio ----------
if (token) start(); else renderLogin();
