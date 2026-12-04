// Configuración compartida entre el Worker (servidor) y la app (navegador).
// Si necesita cambiar nombres de unidades, criterios o umbrales, este es el único lugar.

export const GUIDE_TITLE = 'Guía de Parentalidad Positiva desde el Análisis Funcional de la Conducta';
export const AUTHORS = 'Odelaisy Benavides Vera y Liliana Marcela Torres';
export const SUPERVISOR = 'Manuel Enrique Prada';

export const SCALE_MIN = 1;
export const SCALE_MAX = 10;

// Las observaciones las registran las autoras (no el jurado). En el panel se resaltan las unidades
// con algún criterio por debajo de este valor (1–7) como prioritarias para la retroalimentación.
export const OBS_REQUIRED_BELOW = 8;

export const CRITERIA = [
  { key: 's', short: 'S', name: 'Suficiencia', q: '¿Los elementos de la unidad (acciones, técnicas, preguntas) bastan para cumplir su propósito?' },
  { key: 'c', short: 'C', name: 'Claridad', q: '¿Se comprende con facilidad? ¿La redacción, los términos y la secuencia son adecuados para el terapeuta que la aplicará?' },
  { key: 'co', short: 'Co', name: 'Coherencia', q: '¿Guarda relación lógica con el objetivo de la guía y con el marco del análisis funcional de la conducta?' },
  { key: 'r', short: 'R', name: 'Relevancia', q: '¿Es esencial para la guía? ¿Debe permanecer en ella?' },
  { key: 'a', short: 'A', name: 'Aplicabilidad', q: '¿Es factible aplicarla en el contexto del centro (45 minutos, recursos, población de 4 a 12 años)?' },
];

export const B_ASPECTS = [
  { key: 'objetivo', name: 'Objetivo' },
  { key: 'tecnicas', name: 'Técnicas' },
  { key: 'desarrollo', name: 'Desarrollo de la sesión' },
  { key: 'materiales', name: 'Materiales' },
];

export const MATRICES = {
  A: {
    key: 'A',
    title: 'Matriz A: componentes generales de la guía',
    short: 'Matriz A',
    desc: 'Califique cada componente general de la guía en los cinco criterios, en la escala de 1 a 10.',
    units: [
      { key: 'a1', name: 'Fundamentación teórica y conceptual' },
      { key: 'a2', name: 'Objetivos de la guía' },
      { key: 'a3', name: 'Población y criterios de inclusión' },
      { key: 'a4', name: 'Instrumentos, formatos y anexos' },
      { key: 'a5', name: 'Aspectos éticos y de aplicación profesional' },
    ],
  },
  B: {
    key: 'B',
    title: 'Matriz B: evaluación por sesión',
    short: 'Matriz B',
    desc: 'Califique cada sesión en los cinco criterios, en la escala de 1 a 10.',
    units: [
      { key: 'b1', name: 'Encuadre y evaluación inicial' },
      { key: 'b2', name: 'Evaluación de prácticas parentales y estrés del cuidador' },
      { key: 'b3', name: 'Psicoeducación conductual y análisis funcional' },
      { key: 'b4', name: 'Eventos privados y validación emocional' },
      { key: 'b5', name: 'Instrucciones claras y selección de estrategias' },
      { key: 'b6', name: 'Entrenamiento en estrategias de modificación conductual' },
      { key: 'b7', name: 'Observación y modelamiento en la interacción familiar' },
      { key: 'b8', name: 'Regulación emocional del cuidador' },
      { key: 'b9', name: 'Resolución de problemas y prevención de recaídas' },
    ],
  },
  C: {
    key: 'C',
    title: 'Matriz C: evaluación global y concepto final',
    short: 'Matriz C',
    desc: 'Valore la guía como un todo, respondiendo Sí o No a cada aspecto.',
    items: [
      { key: 'c1', name: 'La guía cubre de forma suficiente el dominio de la parentalidad positiva' },
      { key: 'c2', name: 'Las 11 sesiones guardan una secuencia lógica y progresiva' },
      { key: 'c3', name: 'Las técnicas propuestas son coherentes con el marco teórico declarado' },
      { key: 'c4', name: 'La guía es replicable: otro profesional podría aplicarla de manera equivalente' },
      { key: 'c5', name: 'La guía es adecuada para niños, niñas y adolescentes de 4 a 12 años y sus cuidadores' },
    ],
  },
};

export const PROFILE_FIELDS = [
  { key: 'nombre', label: 'Nombre completo', required: true },
  { key: 'profesion', label: 'Profesión', required: true },
  { key: 'tarjeta', label: 'Tarjeta profesional / registro (si aplica)', required: false },
  { key: 'posgrado', label: 'Formación de posgrado', required: true },
  { key: 'institucion', label: 'Institución donde trabaja actualmente', required: true },
  { key: 'experiencia', label: 'Años de experiencia clínica con niños y familias', required: true, type: 'number' },
  { key: 'correo', label: 'Correo electrónico', required: true, type: 'email' },
];

// Escala de valoración e interpretación (1 a 10)
export const LEVELS = [
  { min: 1, max: 4, name: 'No aprobado', decision: 'Requiere modificaciones importantes en el contenido de la guía.', tone: 'bad' },
  { min: 5, max: 5, name: 'Nivel de revisión', decision: 'Requiere revisión sustancial antes de considerar su aprobación.', tone: 'warn' },
  { min: 6, max: 7, name: 'Aprobación condicionada a ajustes', decision: 'Requiere cambios específicos en el contenido de la guía.', tone: 'warn' },
  { min: 8, max: 9, name: 'Aprobado con ajustes menores', decision: 'Requiere modificaciones puntuales que no comprometen su estructura o propósito.', tone: 'ok' },
  { min: 10, max: 10, name: 'Aprobado', decision: 'Cumple plenamente el criterio evaluado; no requiere modificaciones.', tone: 'good' },
];

// Un promedio se ubica en el nivel de su valor redondeado al entero más cercano (p. ej. 7,5 → 8).
export function levelFor(mean) {
  if (mean == null || Number.isNaN(mean)) return null;
  const r = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(mean)));
  return LEVELS.find((l) => r >= l.min && r <= l.max);
}

// Concepto final (calculado con las matrices A y B; la C no interviene).
export const CONCEPTS = [
  { key: 'sin', name: 'Aprobada sin modificaciones', rule: 'Promedio ≥ 9,5 (nivel 10: Aprobado)', min: 9.5, tone: 'good' },
  { key: 'menores', name: 'Aprobada con ajustes menores', rule: 'Promedio entre 7,5 y 9,49 (niveles 8–9)', min: 7.5, tone: 'ok' },
  { key: 'mayores', name: 'Requiere ajustes mayores y nueva revisión', rule: 'Promedio entre 4,5 y 7,49 (niveles 5–7)', min: 4.5, tone: 'warn' },
  { key: 'no', name: 'No aprobada', rule: 'Promedio < 4,5 (niveles 1–4)', min: -Infinity, tone: 'bad' },
];

export function conceptFor(mean) {
  if (mean == null || Number.isNaN(mean)) return null;
  return CONCEPTS.find((c) => mean >= c.min);
}

// ---------- Validación (misma regla en servidor y navegador) ----------

function validScore(v) {
  return Number.isInteger(v) && v >= SCALE_MIN && v <= SCALE_MAX;
}

export function unitNeedsObs(u) {
  return CRITERIA.some((c) => validScore(u?.[c.key]) && u[c.key] < OBS_REQUIRED_BELOW);
}

// Devuelve lista de problemas; vacía = completa.
export function validateMatrix(matrixKey, data) {
  const errors = [];
  const m = MATRICES[matrixKey];
  if (!m) return ['Matriz desconocida'];
  if (matrixKey === 'C') {
    for (const it of m.items) {
      const v = data?.items?.[it.key];
      if (v !== 'SI' && v !== 'NO') errors.push({ unit: it.key, msg: `Responda Sí o No: “${it.name}”` });
    }
    const d = data?.declaration || {};
    if (!d.noConflict) errors.push({ unit: 'decl', msg: 'Debe marcar la declaración de ausencia de conflicto de interés.' });
    if (!d.consent) errors.push({ unit: 'decl', msg: 'Debe aceptar participar y autorizar el uso agregado de sus calificaciones.' });
    if (!d.nombre || !String(d.nombre).trim()) errors.push({ unit: 'decl', msg: 'Escriba su nombre en la declaración.' });
    if (!d.documento || !String(d.documento).trim()) errors.push({ unit: 'decl', msg: 'Escriba su documento de identidad.' });
    if (!d.firma || !String(d.firma).startsWith('data:image/')) errors.push({ unit: 'decl', msg: 'Firme en el recuadro de firma.' });
    return errors;
  }
  for (const u of m.units) {
    const a = data?.units?.[u.key];
    const missing = CRITERIA.filter((c) => !validScore(a?.[c.key]));
    if (missing.length) errors.push({ unit: u.key, msg: `“${u.name}”: falta calificar ${missing.map((c) => c.name).join(', ')}.` });
  }
  return errors;
}

// ---------- Estadística ----------

export function mean(arr) {
  const v = arr.filter((x) => typeof x === 'number' && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function sd(arr) {
  const v = arr.filter((x) => typeof x === 'number');
  if (v.length < 2) return null;
  const m = mean(v);
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}

// V de Aiken para una escala SCALE_MIN..SCALE_MAX, con IC 95 % por el método score (Penfield y Giacobbi, 2004).
export function aiken(ratings, z = 1.96) {
  const v = ratings.filter((x) => typeof x === 'number');
  const n = v.length;
  if (!n) return null;
  const k = SCALE_MAX - SCALE_MIN;
  const V = v.reduce((a, x) => a + (x - SCALE_MIN), 0) / (n * k);
  const nk = n * k;
  const root = z * Math.sqrt(4 * nk * V * (1 - V) + z * z);
  const lo = (2 * nk * V + z * z - root) / (2 * (nk + z * z));
  const hi = (2 * nk * V + z * z + root) / (2 * (nk + z * z));
  return { V, lo, hi, n };
}
