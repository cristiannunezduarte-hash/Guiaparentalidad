import ASSETS from './assets.gen.js';
import { MATRICES, CRITERIA, B_ASPECTS, PROFILE_FIELDS, SCALE_MIN, SCALE_MAX, validateMatrix } from '../public/shared.js';

const now = () => new Date().toISOString();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
const err = (msg, status = 400) => json({ error: msg }, status);

function randomToken(len = 22) {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}

// ---------- Autenticación de administradoras (token firmado con HMAC) ----------
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]);
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function makeAdminToken(env) {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 14; // 14 días
  return `${exp}.${await hmac(env.ADMIN_PASSWORD, 'admin:' + exp)}`;
}
async function isAdmin(req, env) {
  const h = req.headers.get('authorization') || '';
  const t = h.replace(/^Bearer\s+/i, '');
  const [exp, sig] = t.split('.');
  if (!exp || !sig || Number(exp) < Date.now() || !env.ADMIN_PASSWORD) return false;
  return safeEqual(sig, await hmac(env.ADMIN_PASSWORD, 'admin:' + exp));
}

// ---------- Utilidades de datos ----------
const parse = (s, d = null) => {
  try { return s ? JSON.parse(s) : d; } catch { return d; }
};

async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = { auto_unlock_b: false };
  for (const r of results) s[r.key] = parse(r.value, r.value);
  return s;
}

function cleanScores(src) {
  const out = {};
  for (const c of CRITERIA) {
    const v = Number(src?.[c.key]);
    if (Number.isInteger(v) && v >= SCALE_MIN && v <= SCALE_MAX) out[c.key] = v;
  }
  return out;
}

// Normaliza lo que envía el jurado (descarta claves desconocidas y limita longitudes).
function sanitizeAnswer(matrix, data) {
  const m = MATRICES[matrix];
  if (matrix === 'C') {
    const items = {};
    for (const it of m.items) {
      const v = data?.items?.[it.key];
      if (v === 'SI' || v === 'NO') items[it.key] = v;
    }
    const d = data?.declaration || {};
    const firma = typeof d.firma === 'string' && d.firma.startsWith('data:image/') && d.firma.length < 300000 ? d.firma : '';
    return {
      items,
      comment: String(data?.comment || '').slice(0, 5000),
      declaration: {
        noConflict: !!d.noConflict,
        consent: !!d.consent,
        acknowledgements: !!d.acknowledgements,
        nombre: String(d.nombre || '').slice(0, 200),
        documento: String(d.documento || '').slice(0, 60),
        firma,
      },
    };
  }
  const units = {};
  for (const u of m.units) {
    const a = data?.units?.[u.key];
    if (!a) continue;
    units[u.key] = cleanScores(a); // las observaciones las registran las autoras en la retroalimentación
  }
  return { units };
}

async function jurorByToken(env, token) {
  if (!token || token.length < 10) return null;
  return env.DB.prepare('SELECT * FROM jurors WHERE token = ?').bind(token).first();
}

async function jurorState(env, j) {
  const settings = await getSettings(env);
  const { results } = await env.DB.prepare('SELECT matrix, data, status, updated_at, submitted_at FROM answers WHERE juror_id = ?').bind(j.id).all();
  const answers = {};
  for (const r of results) answers[r.matrix] = { data: parse(r.data, {}), status: r.status, updated_at: r.updated_at, submitted_at: r.submitted_at };
  const aDone = answers.A?.status === 'submitted';
  const bDone = answers.B?.status === 'submitted';
  return {
    id: j.id,
    label: j.label,
    profile: parse(j.profile, null),
    profile_at: j.profile_at,
    answers,
    access: {
      A: !!j.profile_at,
      B: aDone && (!!j.b_unlocked || !!settings.auto_unlock_b),
      C: bDone,
    },
  };
}

function canEdit(state, matrix) {
  return state.access[matrix] && state.answers[matrix]?.status !== 'submitted';
}

async function saveAnswer(env, jurorId, matrix, data, submit) {
  const t = now();
  await env.DB.prepare(
    `INSERT INTO answers (juror_id, matrix, data, status, updated_at, submitted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(juror_id, matrix) DO UPDATE SET data = excluded.data, status = excluded.status, updated_at = excluded.updated_at, submitted_at = excluded.submitted_at`
  ).bind(jurorId, matrix, JSON.stringify(data), submit ? 'submitted' : 'draft', t, submit ? t : null).run();
}

// ---------- Rutas ----------
async function handleJuror(req, env, parts) {
  // /api/j/:token[/profile | /answers/:matrix | /submit/:matrix]
  const j = await jurorByToken(env, parts[2]);
  if (!j) return err('Enlace no válido. Verifique el enlace que le enviaron.', 404);
  const action = parts[3];

  if (!action && req.method === 'GET') return json(await jurorState(env, j));

  if (action === 'profile' && req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    const profile = {};
    for (const f of PROFILE_FIELDS) profile[f.key] = String(body?.[f.key] ?? '').trim().slice(0, 300);
    const missing = PROFILE_FIELDS.filter((f) => f.required && !profile[f.key]);
    if (missing.length) return err('Complete: ' + missing.map((f) => f.label).join(', '));
    const st = await jurorState(env, j);
    if (st.answers.A?.status === 'submitted') return err('El perfil ya no puede modificarse después de enviar la Matriz A.', 409);
    profile.fecha = new Date().toISOString().slice(0, 10);
    await env.DB.prepare('UPDATE jurors SET profile = ?, profile_at = COALESCE(profile_at, ?) WHERE id = ?').bind(JSON.stringify(profile), now(), j.id).run();
    return json(await jurorState(env, await jurorByToken(env, j.token)));
  }

  const matrix = parts[4];
  if ((action === 'answers' || action === 'submit') && MATRICES[matrix]) {
    const st = await jurorState(env, j);
    if (st.answers[matrix]?.status === 'submitted') return err('Esta matriz ya fue enviada y no puede modificarse.', 409);
    if (!st.access[matrix]) return err('Esta matriz todavía no está habilitada.', 403);
    const body = await req.json().catch(() => ({}));
    const data = sanitizeAnswer(matrix, body?.data);
    if (action === 'answers' && req.method === 'PUT') {
      await saveAnswer(env, j.id, matrix, data, false);
      return json({ ok: true, saved_at: now() });
    }
    if (action === 'submit' && req.method === 'POST') {
      const errors = validateMatrix(matrix, data);
      if (errors.length) return json({ error: 'La matriz está incompleta.', errors }, 422);
      if (matrix === 'C') data.declaration.fecha = new Date().toISOString().slice(0, 10);
      await saveAnswer(env, j.id, matrix, data, true);
      return json(await jurorState(env, j));
    }
  }
  return err('Ruta no encontrada', 404);
}

async function handleAdmin(req, env, parts) {
  const action = parts[2];
  if (action === 'login' && req.method === 'POST') {
    const { password } = await req.json().catch(() => ({}));
    if (!env.ADMIN_PASSWORD) return err('Falta configurar ADMIN_PASSWORD en el Worker.', 500);
    if (!password || !safeEqual(String(password), env.ADMIN_PASSWORD)) {
      await new Promise((r) => setTimeout(r, 600));
      return err('Contraseña incorrecta', 401);
    }
    return json({ token: await makeAdminToken(env) });
  }
  if (!(await isAdmin(req, env))) return err('No autorizado', 401);

  if (action === 'ping' && req.method === 'GET') return json({ ok: true });

  if (action === 'data' && req.method === 'GET') {
    const [jurors, answers, revisions, settings] = await Promise.all([
      env.DB.prepare('SELECT * FROM jurors ORDER BY created_at').all(),
      env.DB.prepare('SELECT * FROM answers').all(),
      env.DB.prepare('SELECT * FROM revisions').all(),
      getSettings(env),
    ]);
    return json({
      settings,
      jurors: jurors.results.map((j) => ({ ...j, profile: parse(j.profile, null) })),
      answers: answers.results.map((a) => ({ ...a, data: parse(a.data, {}) })),
      revisions: revisions.results.map((r) => ({ ...r, data: parse(r.data, {}) })),
    });
  }

  if (action === 'jurors' && req.method === 'POST' && !parts[3]) {
    const { label, email } = await req.json().catch(() => ({}));
    const id = randomToken(10);
    const token = randomToken(22);
    await env.DB.prepare('INSERT INTO jurors (id, token, label, email, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, token, String(label || '').slice(0, 200), String(email || '').slice(0, 200), now()).run();
    return json({ id, token });
  }

  if (action === 'jurors' && parts[3]) {
    const id = parts[3];
    if (req.method === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM answers WHERE juror_id = ?').bind(id),
        env.DB.prepare('DELETE FROM revisions WHERE juror_id = ?').bind(id),
        env.DB.prepare('DELETE FROM jurors WHERE id = ?').bind(id),
      ]);
      return json({ ok: true });
    }
    if (req.method === 'PATCH') {
      const body = await req.json().catch(() => ({}));
      if ('b_unlocked' in body)
        await env.DB.prepare('UPDATE jurors SET b_unlocked = ?, b_unlocked_at = ? WHERE id = ?').bind(body.b_unlocked ? 1 : 0, body.b_unlocked ? now() : null, id).run();
      if ('label' in body || 'email' in body)
        await env.DB.prepare('UPDATE jurors SET label = COALESCE(?, label), email = COALESCE(?, email) WHERE id = ?')
          .bind(body.label ?? null, body.email ?? null, id).run();
      return json({ ok: true });
    }
  }

  if (action === 'unlock-b-all' && req.method === 'POST') {
    const r = await env.DB.prepare(
      `UPDATE jurors SET b_unlocked = 1, b_unlocked_at = ? WHERE b_unlocked = 0 AND id IN (SELECT juror_id FROM answers WHERE matrix = 'A' AND status = 'submitted')`
    ).bind(now()).run();
    return json({ ok: true, changed: r.meta?.changes ?? 0 });
  }

  if (action === 'settings' && req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    if ('auto_unlock_b' in body)
      await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind('auto_unlock_b', JSON.stringify(!!body.auto_unlock_b)).run();
    return json(await getSettings(env));
  }

  if (action === 'revisions' && req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    const { juror_id, matrix, unit_key } = body || {};
    const m = MATRICES[matrix];
    if (!m || matrix === 'C') return err('Matriz no válida');
    if (unit_key !== '_general' && !m.units.some((u) => u.key === unit_key)) return err('Unidad no válida');
    const ans = await env.DB.prepare('SELECT status FROM answers WHERE juror_id = ? AND matrix = ?').bind(juror_id, matrix).first();
    if (ans?.status !== 'submitted') return err('El jurado aún no ha enviado esta matriz.', 409);
    const d = body.data || {};
    const changes = d.changes === 'SI' || d.changes === 'NO' ? d.changes : null;
    const data = { note: String(d.note || '').slice(0, 8000), changes };
    if (matrix === 'B' && unit_key !== '_general')
      data.aspects = (Array.isArray(d.aspects) ? d.aspects : []).filter((x) => B_ASPECTS.some((a) => a.key === x));
    if (changes === 'SI' && unit_key !== '_general') {
      data.scores = cleanScores(d.scores);
      data.obs = String(d.obs || '').slice(0, 5000);
      if (CRITERIA.some((c) => !(c.key in data.scores))) return err('Indique la nueva calificación en los cinco criterios.');
    }
    await env.DB.prepare(
      `INSERT INTO revisions (juror_id, matrix, unit_key, data, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(juror_id, matrix, unit_key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(juror_id, matrix, unit_key, JSON.stringify(data), now()).run();
    return json({ ok: true, data, updated_at: now() });
  }

  // Reinicio total para pruebas. Exige la contraseña y la frase de confirmación.
  if (action === 'reset' && req.method === 'POST') {
    const { password, confirm, keepJurors } = await req.json().catch(() => ({}));
    if (confirm !== 'REINICIAR') return err('Escriba REINICIAR para confirmar.');
    if (!password || !safeEqual(String(password), env.ADMIN_PASSWORD)) return err('Contraseña incorrecta', 403);
    const stmts = [env.DB.prepare('DELETE FROM answers'), env.DB.prepare('DELETE FROM revisions'), env.DB.prepare('DELETE FROM settings')];
    stmts.push(keepJurors
      ? env.DB.prepare('UPDATE jurors SET profile = NULL, profile_at = NULL, b_unlocked = 0, b_unlocked_at = NULL')
      : env.DB.prepare('DELETE FROM jurors'));
    await env.DB.batch(stmts);
    return json({ ok: true });
  }

  return err('Ruta no encontrada', 404);
}

function serveAsset(path) {
  if (path === '/admin' || path === '/admin/') path = '/admin.html';
  let a = ASSETS[path];
  if (!a && !/\.[a-z0-9]+$/i.test(path)) a = ASSETS['/index.html']; // /, /j/<token>
  if (!a) return new Response('No encontrado', { status: 404 });
  return new Response(a.body, {
    headers: {
      'content-type': a.type,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex',
    },
  });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean); // ['api', 'j'|'admin', ...]
    try {
      if (parts[0] === 'api' && parts[1] === 'j') return await handleJuror(req, env, parts);
      if (parts[0] === 'api' && parts[1] === 'admin') return await handleAdmin(req, env, parts);
      if (parts[0] === 'api') return err('Ruta no encontrada', 404);
      return serveAsset(url.pathname);
    } catch (e) {
      console.error(e);
      return err('Error del servidor: ' + (e?.message || e), 500);
    }
  },
};
