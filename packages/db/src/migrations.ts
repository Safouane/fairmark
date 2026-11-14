export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Schema history. Never edit a released migration: add a new one.
 * The full model is created up front (docs/02-architecture.md, docs/03-traceability.md) so later
 * phases add behaviour, not tables.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: /* sql */ `
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- ── Curriculum ───────────────────────────────────────────────────────────────
CREATE TABLE curriculum_nodes (
  id        TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES curriculum_nodes(id) ON DELETE RESTRICT,
  kind      TEXT NOT NULL CHECK (kind IN ('subject', 'unit', 'lesson', 'objective')),
  code      TEXT,
  title     TEXT NOT NULL,
  position  INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX curriculum_nodes_parent ON curriculum_nodes(parent_id, position);

-- ── Question bank ────────────────────────────────────────────────────────────
CREATE TABLE banks (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  subject_node_id TEXT REFERENCES curriculum_nodes(id),
  created_at      TEXT NOT NULL,
  deleted_at      TEXT
) STRICT;

CREATE TABLE questions (
  id           TEXT PRIMARY KEY,
  bank_id      TEXT NOT NULL REFERENCES banks(id),
  type         TEXT NOT NULL CHECK (type IN ('MCQ_SINGLE','MCQ_MULTI','TRUE_FALSE','MATCHING','BLANKS','SHORT_ANSWER','ESSAY','CODE')),
  stem_html    TEXT NOT NULL,
  stem_text    TEXT NOT NULL,              -- plain text for search and list rows
  payload      TEXT NOT NULL CHECK (json_valid(payload)),
  points       REAL NOT NULL CHECK (points > 0),
  difficulty   TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
  model_answer TEXT,
  rubric       TEXT CHECK (rubric IS NULL OR json_valid(rubric)),
  revision     INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT
) STRICT;
CREATE INDEX questions_bank ON questions(bank_id, id) WHERE deleted_at IS NULL;
CREATE INDEX questions_type ON questions(type) WHERE deleted_at IS NULL;

CREATE TABLE question_objectives (
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  node_id     TEXT NOT NULL REFERENCES curriculum_nodes(id),
  PRIMARY KEY (question_id, node_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX question_objectives_node ON question_objectives(node_id);

CREATE TABLE tags (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
) STRICT;
CREATE TABLE question_tags (
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  tag_id      TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, tag_id)
) STRICT, WITHOUT ROWID;

-- Full-text search. Stores its own copy (5k short stems is tiny) so backups made with
-- VACUUM INTO can never desynchronise rowids from an external-content index.
CREATE VIRTUAL TABLE questions_fts USING fts5(
  question_id UNINDEXED,
  stem_text,
  tags,
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER questions_fts_insert AFTER INSERT ON questions BEGIN
  INSERT INTO questions_fts (question_id, stem_text, tags) VALUES (NEW.id, NEW.stem_text, '');
END;
CREATE TRIGGER questions_fts_update AFTER UPDATE OF stem_text ON questions BEGIN
  UPDATE questions_fts SET stem_text = NEW.stem_text WHERE question_id = NEW.id;
END;
CREATE TRIGGER questions_fts_delete AFTER DELETE ON questions BEGIN
  DELETE FROM questions_fts WHERE question_id = OLD.id;
END;

-- ── Exams ────────────────────────────────────────────────────────────────────
CREATE TABLE exams (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  settings   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings)),
  status     TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE exam_items (
  exam_id         TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  position        INTEGER NOT NULL CHECK (position > 0),
  question_id     TEXT NOT NULL REFERENCES questions(id),
  points_override REAL CHECK (points_override IS NULL OR points_override > 0),
  PRIMARY KEY (exam_id, position)
) STRICT, WITHOUT ROWID;

-- Immutable published snapshots: grading only ever reads these.
CREATE TABLE exam_versions (
  id              TEXT PRIMARY KEY,
  exam_id         TEXT NOT NULL REFERENCES exams(id),
  n               INTEGER NOT NULL CHECK (n > 0),
  snapshot        TEXT NOT NULL CHECK (json_valid(snapshot)),
  snapshot_sha256 TEXT NOT NULL,
  published_at    TEXT NOT NULL,
  UNIQUE (exam_id, n)
) STRICT;
CREATE TRIGGER exam_versions_no_update BEFORE UPDATE ON exam_versions BEGIN
  SELECT RAISE(ABORT, 'exam_versions are immutable');
END;
CREATE TRIGGER exam_versions_no_delete BEFORE DELETE ON exam_versions BEGIN
  SELECT RAISE(ABORT, 'exam_versions are immutable');
END;

-- ── People ───────────────────────────────────────────────────────────────────
CREATE TABLE classes (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  school_year TEXT NOT NULL,
  UNIQUE (name, school_year)
) STRICT;

CREATE TABLE students (
  id           TEXT PRIMARY KEY,
  class_id     TEXT NOT NULL REFERENCES classes(id),
  massar_code  TEXT,
  last_name    TEXT NOT NULL,
  first_name   TEXT NOT NULL,
  order_number INTEGER,
  archived_at  TEXT
) STRICT;
CREATE INDEX students_class ON students(class_id, order_number);
CREATE UNIQUE INDEX students_massar ON students(massar_code) WHERE massar_code IS NOT NULL;

-- ── Collection and grading ───────────────────────────────────────────────────
CREATE TABLE submissions (
  id              TEXT PRIMARY KEY,
  exam_version_id TEXT NOT NULL REFERENCES exam_versions(id),
  file_sha256     TEXT NOT NULL UNIQUE,     -- duplicate files are skipped at import
  raw             TEXT NOT NULL CHECK (json_valid(raw)),
  duration_s      INTEGER NOT NULL DEFAULT 0,
  device          TEXT,
  received_at     TEXT NOT NULL
) STRICT;
CREATE INDEX submissions_version ON submissions(exam_version_id);

CREATE TABLE submission_students (
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  student_id    TEXT NOT NULL REFERENCES students(id),
  PRIMARY KEY (submission_id, student_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX submission_students_student ON submission_students(student_id);

CREATE TABLE answers (
  id              TEXT PRIMARY KEY,
  submission_id   TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  item_position   INTEGER NOT NULL,
  response        TEXT CHECK (response IS NULL OR json_valid(response)),
  max_points      REAL NOT NULL,
  auto_points     REAL,
  ai_points       REAL,
  override_points REAL,
  override_reason TEXT,
  final_points    REAL GENERATED ALWAYS AS (COALESCE(override_points, ai_points, auto_points, 0)) STORED,
  status          TEXT NOT NULL CHECK (status IN ('graded', 'unanswered', 'invalid', 'needs_ai', 'needs_review', 'reviewed')),
  -- a teacher override always carries a reason (it is shown in the inspector dossier)
  CHECK (override_points IS NULL OR length(trim(coalesce(override_reason, ''))) > 0),
  UNIQUE (submission_id, item_position)
) STRICT;
CREATE INDEX answers_status ON answers(status) WHERE status IN ('needs_ai', 'needs_review');

CREATE TABLE grading_jobs (
  id          TEXT PRIMARY KEY,
  answer_id   TEXT NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
  state       TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  model       TEXT,
  request     TEXT CHECK (request IS NULL OR json_valid(request)),
  response    TEXT CHECK (response IS NULL OR json_valid(response)),
  error       TEXT,
  queued_at   TEXT NOT NULL,
  started_at  TEXT,
  finished_at TEXT
) STRICT;
CREATE INDEX grading_jobs_state ON grading_jobs(state, queued_at);

CREATE TABLE telemetry_events (
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  t             REAL NOT NULL,
  kind          TEXT NOT NULL
) STRICT;
CREATE INDEX telemetry_events_submission ON telemetry_events(submission_id);

CREATE VIEW submission_totals AS
SELECT s.id                AS submission_id,
       s.exam_version_id   AS exam_version_id,
       SUM(a.final_points) AS points,
       SUM(a.max_points)   AS max_points,
       SUM(a.status IN ('needs_ai', 'needs_review')) AS pending
FROM submissions s
JOIN answers a ON a.submission_id = s.id
GROUP BY s.id;

-- ── Pedagogy and traceability ────────────────────────────────────────────────
CREATE TABLE progressions (
  id           TEXT PRIMARY KEY,
  class_id     TEXT NOT NULL REFERENCES classes(id),
  node_id      TEXT NOT NULL REFERENCES curriculum_nodes(id),
  planned_week TEXT NOT NULL CHECK (planned_week GLOB '[0-9][0-9][0-9][0-9]-W[0-9][0-9]'),
  UNIQUE (class_id, node_id)
) STRICT;

CREATE TABLE lesson_sessions (
  id         TEXT PRIMARY KEY,
  class_id   TEXT NOT NULL REFERENCES classes(id),
  date       TEXT NOT NULL,
  period     TEXT,
  status     TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'delivered', 'postponed', 'cancelled')),
  reason     TEXT,
  note       TEXT,
  updated_at TEXT NOT NULL,
  CHECK (status NOT IN ('postponed', 'cancelled') OR length(trim(coalesce(reason, ''))) > 0)
) STRICT;
CREATE INDEX lesson_sessions_date ON lesson_sessions(date, class_id);

CREATE TABLE lesson_session_nodes (
  session_id TEXT NOT NULL REFERENCES lesson_sessions(id) ON DELETE CASCADE,
  node_id    TEXT NOT NULL REFERENCES curriculum_nodes(id),
  PRIMARY KEY (session_id, node_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE interventions (
  id                        TEXT PRIMARY KEY,
  kind                      TEXT NOT NULL CHECK (kind IN ('remediation', 'support', 'enrichment')),
  title                     TEXT NOT NULL,
  plan                      TEXT,
  status                    TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  follow_up_exam_version_id TEXT REFERENCES exam_versions(id),
  created_at                TEXT NOT NULL,
  closed_at                 TEXT
) STRICT;
CREATE TABLE intervention_students (
  intervention_id TEXT NOT NULL REFERENCES interventions(id) ON DELETE CASCADE,
  student_id      TEXT NOT NULL REFERENCES students(id),
  PRIMARY KEY (intervention_id, student_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE intervention_objectives (
  intervention_id TEXT NOT NULL REFERENCES interventions(id) ON DELETE CASCADE,
  node_id         TEXT NOT NULL REFERENCES curriculum_nodes(id),
  PRIMARY KEY (intervention_id, node_id)
) STRICT, WITHOUT ROWID;

-- Content-addressed evidence files (stored as blobs/ab/cd/<sha256> on disk).
CREATE TABLE evidence_blobs (
  sha256        TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  mime          TEXT NOT NULL,
  size          INTEGER NOT NULL CHECK (size >= 0),
  original_name TEXT,
  added_at      TEXT NOT NULL
) STRICT;

-- Tamper-evident, append-only activity log (docs/03-traceability.md).
CREATE TABLE activity_log (
  seq       INTEGER PRIMARY KEY,
  ts_utc    TEXT NOT NULL,
  tz        TEXT NOT NULL,
  mono_ms   INTEGER NOT NULL,
  kind      TEXT NOT NULL,
  entity    TEXT,
  payload   TEXT NOT NULL CHECK (json_valid(payload)),
  evidence  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence)),
  prev_hash TEXT NOT NULL,
  hash      TEXT NOT NULL UNIQUE
) STRICT;
CREATE INDEX activity_log_kind ON activity_log(kind, seq);
CREATE INDEX activity_log_entity ON activity_log(entity, seq);

CREATE TRIGGER activity_log_no_update BEFORE UPDATE ON activity_log BEGIN
  SELECT RAISE(ABORT, 'activity_log is append-only');
END;
CREATE TRIGGER activity_log_no_delete BEFORE DELETE ON activity_log BEGIN
  SELECT RAISE(ABORT, 'activity_log is append-only');
END;
-- The database itself refuses gaps and broken links, whatever code writes to it.
CREATE TRIGGER activity_log_contiguous BEFORE INSERT ON activity_log
WHEN NEW.seq IS NOT COALESCE((SELECT MAX(seq) FROM activity_log), 0) + 1
  OR NEW.prev_hash IS NOT COALESCE((SELECT hash FROM activity_log ORDER BY seq DESC LIMIT 1), '${'0'.repeat(64)}')
BEGIN
  SELECT RAISE(ABORT, 'activity_log entries must extend the chain');
END;
`,
  },
  {
    version: 2,
    name: 'question_media',
    sql: /* sql */ `
-- Content-addressed question images. Base64 text keeps every driver (Rust IPC, WASM, node)
-- on plain JSON values; images are compressed first, so the overhead stays small.
-- Stored in the database itself, so VACUUM INTO backups always include them.
CREATE TABLE media (
  sha256     TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  mime       TEXT NOT NULL CHECK (mime IN ('image/webp', 'image/png', 'image/jpeg')),
  width      INTEGER NOT NULL CHECK (width > 0),
  height     INTEGER NOT NULL CHECK (height > 0),
  size       INTEGER NOT NULL CHECK (size > 0),
  data       TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER media_no_update BEFORE UPDATE ON media BEGIN
  SELECT RAISE(ABORT, 'media is immutable (content-addressed)');
END;
`,
  },
  {
    version: 3,
    name: 'ai_grading',
    sql: /* sql */ `
-- Model library: GGUF files run by the bundled llama-server, or models already in Ollama.
-- The teacher swaps models freely; rows are only ever soft-removed so old grades keep their model.
CREATE TABLE ai_models (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('gguf', 'ollama')),
  location   TEXT NOT NULL,          -- file path (gguf) or model tag (ollama)
  size_bytes INTEGER,
  sha256     TEXT CHECK (sha256 IS NULL OR length(sha256) = 64),
  tier       TEXT NOT NULL CHECK (tier IN ('light', 'standard', 'large')),
  ctx        INTEGER NOT NULL DEFAULT 4096 CHECK (ctx BETWEEN 1024 AND 32768),
  added_at   TEXT NOT NULL,
  removed_at TEXT
) STRICT;
CREATE UNIQUE INDEX ai_models_location ON ai_models(kind, location) WHERE removed_at IS NULL;

-- One run = one model grading one exam version. 'grade' runs write AI points; 'compare' runs only
-- record what another model would give, until the teacher adopts them.
CREATE TABLE ai_runs (
  id              TEXT PRIMARY KEY,
  exam_version_id TEXT NOT NULL REFERENCES exam_versions(id),
  model_id        TEXT NOT NULL REFERENCES ai_models(id),
  model_name      TEXT NOT NULL,
  model_sha256    TEXT,
  prompt_version  TEXT NOT NULL,
  purpose         TEXT NOT NULL CHECK (purpose IN ('grade', 'compare')),
  state           TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'paused', 'done', 'cancelled')),
  adopted_at      TEXT,
  created_at      TEXT NOT NULL,
  finished_at     TEXT
) STRICT;
CREATE INDEX ai_runs_version ON ai_runs(exam_version_id, created_at);

-- The Phase 1 placeholder table was never written to: replaced by per-run jobs that keep each result.
DROP INDEX grading_jobs_state;
DROP TABLE grading_jobs;
CREATE TABLE grading_jobs (
  id            TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  answer_id     TEXT NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
  state         TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  points        REAL,
  confidence    REAL,
  review_reason TEXT CHECK (review_reason IS NULL OR review_reason IN ('unparseable', 'low_confidence', 'zero_on_answer')),
  detail        TEXT CHECK (detail IS NULL OR json_valid(detail)),  -- criteria decisions + feedback
  raw           TEXT,                                               -- the model's reply, verbatim
  error         TEXT,
  ms            INTEGER,
  queued_at     TEXT NOT NULL,
  started_at    TEXT,
  finished_at   TEXT,
  UNIQUE (run_id, answer_id)
) STRICT;
CREATE INDEX grading_jobs_queue ON grading_jobs(run_id, state);
CREATE INDEX grading_jobs_answer ON grading_jobs(answer_id);

-- The job whose result is in answers.ai_points (criteria, feedback, model shown to the teacher).
ALTER TABLE answers ADD COLUMN ai_job_id TEXT REFERENCES grading_jobs(id) ON DELETE SET NULL;
`,
  },
  {
    version: 4,
    name: 'planning',
    sql: /* sql */ `
-- Which part of the curriculum a class follows (its progression is built from that subject's lessons).
CREATE TABLE class_subjects (
  class_id        TEXT PRIMARY KEY REFERENCES classes(id),
  subject_node_id TEXT NOT NULL REFERENCES curriculum_nodes(id)
) STRICT;

-- Weekly timetable. Removing a slot keeps the sessions already generated from it.
CREATE TABLE timetable_slots (
  id         TEXT PRIMARY KEY,
  class_id   TEXT NOT NULL REFERENCES classes(id),
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time   TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time > start_time),
  created_at TEXT NOT NULL,
  removed_at TEXT
) STRICT;
CREATE INDEX timetable_slots_class ON timetable_slots(class_id) WHERE removed_at IS NULL;

-- Holidays and other days without lessons.
CREATE TABLE calendar_breaks (
  id         TEXT PRIMARY KEY,
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date   TEXT NOT NULL CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND end_date >= start_date),
  label      TEXT NOT NULL
) STRICT;

-- Sessions are generated from the timetable (one per slot and date) or added by hand (slot_id NULL).
ALTER TABLE lesson_sessions ADD COLUMN slot_id TEXT REFERENCES timetable_slots(id);
CREATE UNIQUE INDEX lesson_sessions_slot_date ON lesson_sessions(slot_id, date) WHERE slot_id IS NOT NULL;
-- A lesson usually takes several sessions: done = 1 when this session finished it.
ALTER TABLE lesson_session_nodes ADD COLUMN done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1));

ALTER TABLE interventions ADD COLUMN class_id TEXT REFERENCES classes(id);
ALTER TABLE interventions ADD COLUMN source_exam_version_id TEXT REFERENCES exam_versions(id);
ALTER TABLE interventions ADD COLUMN outcome TEXT;
CREATE TABLE intervention_sessions (
  id              TEXT PRIMARY KEY,
  intervention_id TEXT NOT NULL REFERENCES interventions(id) ON DELETE CASCADE,
  date            TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  note            TEXT,
  created_at      TEXT NOT NULL
) STRICT;
CREATE INDEX intervention_sessions_intervention ON intervention_sessions(intervention_id, date);
`,
  },
];
