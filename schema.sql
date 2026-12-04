CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS jurors (
  id TEXT PRIMARY KEY,
  token TEXT UNIQUE NOT NULL,
  label TEXT,
  email TEXT,
  created_at TEXT,
  profile TEXT,
  profile_at TEXT,
  b_unlocked INTEGER DEFAULT 0,
  b_unlocked_at TEXT
);
-- Respuestas originales de los jurados. Una vez 'submitted' nunca se modifican.
CREATE TABLE IF NOT EXISTS answers (
  juror_id TEXT NOT NULL,
  matrix TEXT NOT NULL,
  data TEXT,
  status TEXT DEFAULT 'draft',
  updated_at TEXT,
  submitted_at TEXT,
  PRIMARY KEY (juror_id, matrix)
);
-- Retroalimentación (solo administradoras). Tabla separada: no toca la calificación inicial.
CREATE TABLE IF NOT EXISTS revisions (
  juror_id TEXT NOT NULL,
  matrix TEXT NOT NULL,
  unit_key TEXT NOT NULL,
  data TEXT,
  updated_at TEXT,
  PRIMARY KEY (juror_id, matrix, unit_key)
);
-- Garantía de integridad: una respuesta enviada no puede modificarse jamás.
CREATE TRIGGER IF NOT EXISTS lock_submitted_answers
BEFORE UPDATE ON answers WHEN OLD.status = 'submitted'
BEGIN SELECT RAISE(ABORT, 'La respuesta enviada es inmodificable'); END;
