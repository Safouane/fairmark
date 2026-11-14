# 03 · Inspector traceability

## Problem

During an inspection a teacher must show:
- what was planned (the annual progression)
- what was actually taught and when (the cahier de textes / دفتر النصوص)
- how learning was assessed
- what was done for struggling students (remediation / الدعم والتقوية)

Today these records live on paper or in scattered files. They are often rebuilt from memory the week before a visit, and their timestamps cannot be trusted.

## Design principle: evidence by default

A manual journal decays within weeks, so the app does not ask teachers to keep a diary.
- **Every normal action records itself** in the same database transaction as the change (transactional outbox).
- The teacher's extra effort is about **one click per lesson** on the Today screen.
- Everything else is captured as a side effect of planning, assessing and grading.

## Pedagogy model

| Table | Holds |
|---|---|
| `curriculum_nodes` | Subject → unit → lesson → learning objective tree, with official codes. Imported from a template file (shareable between teachers on USB) or typed once. |
| `progressions` | Planned week or date per node per class: the annual progression. |
| `lesson_sessions` | `date, class_id, period, node_ids, status (planned/delivered/postponed/cancelled), reason, note, evidence_ids`. This is the digital cahier de textes. Sessions are **pre-generated** from the progression and the weekly timetable. |
| `question_objectives` | Links questions to objectives, so every graded answer feeds **mastery per objective**. |
| `interventions` | `kind (remediation/support/enrichment), objective_ids, student_ids, plan, sessions, follow_up_exam_version_id, status`. Before/after mastery is computed automatically. |
| `evidence_blobs` | Content-addressed files (`sha256`, mime, size, original name) stored in `blobs/ab/cd/<sha256>`: board photos, worksheets, scans. |

**Generated sessions.** Planned sessions are derived data, created from the weekly timetable (outside holidays and the school year) and not logged themselves; only what the teacher records about them is. A session counts towards coverage only when it is delivered, and a lesson only when a session marks it finished.

**Suggested interventions.** After each assessment, item analysis finds objectives where a group scored below a threshold (default 50 %). The Today screen then proposes: "7 students below 50 % on objective 3.2 — create a remediation group?" It takes one click and is pre-filled.

## Event catalogue (written automatically)

| Event `kind` | Emitted when | Payload (key fields) |
|---|---|---|
| `calendar.year_set`, `calendar.break_added` / `_removed`, `timetable.slot_added` / `_removed`, `class.subject_set` | School calendar and weekly timetable set up | dates, class, weekday and times |
| `progression.set` | A plan is imported, copied or edited (one event per save) | class, source (edit / import / copy), changed lessons and weeks |
| `lesson.delivered` / `.postponed` / `.cancelled` | Today screen or lesson log, one click | class, date, period, lessons (with "finished"), reason, note |
| `lesson.reopened` | A mistaken entry is corrected (the session goes back to planned) | previous status, reason |
| `evidence.attached` | File added anywhere | sha256, mime, linked entity |
| `exam.published` | Version created | exam id, version, snapshot sha256, objectives |
| `exam.exported` | `exam.html` generated | version, class, file sha256 |
| `submissions.imported` | Import committed | version, counts, file hashes |
| `ai.run_started` / `.run_finished` / `.run_cancelled` / `.run_adopted`, `ai.model_*` | AI grading runs and model library | version, model, model sha256, prompt version, counts |
| `grade.overridden` | Teacher changes a score | answer id, old → new, **reason (required)** |
| `intervention.created` / `.session` / `.follow_up_set` / `.closed` | Remediation workflow | students, objectives, source assessment, session notes, outcome with before → after mastery |
| `correction` | Fixing an earlier entry | `corrects_seq`, explanation |
| `key.created` | First run, or the database is used on a PC without the key | public key, fingerprint, previous fingerprint |
| `checkpoint` | Daily (at app start, when the log grew), and at every dossier export | signed seq + head hash |
| `anchor.recorded` | The teacher records a code seen outside the PC (inspection report, paper cahier, administration) | code, matched entry, kind, note |
| `dossier.exported` | Dossier saved (appears in the next dossier) | period, classes, manifest sha256, head seq |

## Tamper-evident log

```sql
CREATE TABLE activity_log (
  seq        INTEGER PRIMARY KEY,          -- strictly increasing
  ts_utc     TEXT NOT NULL,                -- ISO-8601
  tz         TEXT NOT NULL,                -- e.g. Africa/Casablanca
  mono_ms    INTEGER NOT NULL,             -- monotonic counter since install (detects clock rewinds)
  kind       TEXT NOT NULL,
  entity     TEXT,                         -- "exam_version:01JD…"
  payload    TEXT NOT NULL,                -- canonical JSON (RFC 8785 JCS)
  evidence   TEXT NOT NULL DEFAULT '[]',   -- array of sha256
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL                 -- sha256(prev_hash || 0x1F || JCS(row without hash))
) STRICT;
CREATE TRIGGER activity_log_no_update BEFORE UPDATE ON activity_log BEGIN SELECT RAISE(ABORT,'append-only'); END;
CREATE TRIGGER activity_log_no_delete BEFORE DELETE ON activity_log BEGIN SELECT RAISE(ABORT,'append-only'); END;
```

- **Append-only.** Mistakes are fixed with `correction` events that reference the original, so history is never rewritten. Grade overrides require a reason.
- **Signing:**
  - An Ed25519 key pair is generated on first run.
  - The private key is stored in Windows Credential Manager (target `Fairmark/teacher-signing-key`), never in the database.
  - The public key is committed in the log by a `key.created` event. A database moved to a PC without the key gets a new key, logged the same way with the previous fingerprint.
  - The public key and its fingerprint are printed on every dossier.
  - `checkpoint` events sign the head hash.
- **Clock sanity:** if `ts_utc` goes backwards while `mono_ms` advances, a `clock.anomaly` event is logged and shown in the dossier.
- **Verification** is a pure function in `packages/core/log`. The app re-verifies the chain at startup and before every export.

### What this does and does not prove

A teacher who controls the machine could, in theory, delete the database and regenerate a fake chain with new timestamps. Hashing alone cannot prevent that. Evidential value comes from **external anchors**: once a hash has been seen outside the machine, everything before it can no longer be silently changed.

1. **Checkpoint code.** Every day the Today screen shows a short code, e.g. `2026-11-14 · K7QM-3ZP9-XA`: the date plus 10 base32 characters of the head hash, with a QR code. Teachers can copy it into the paper cahier or a monthly report to the head of school.
2. **Inspection visit.** The inspector writes the dossier's head-hash code on the visit report. The next dossier must contain that exact hash in its chain.
3. **Administration export (optional).** Monthly, a signed `log-<period>.jsonl` goes on the school administration's USB.

The documents state this honestly: the log is **tamper-evident once anchored**, not tamper-proof.

## The Inspector Dossier

**One click:** Dossier → choose period, class(es) and subject → **Export**. The output is one ZIP file:

```
dossier_<teacher>_<subject>_<period>.zip
├── dossier.html           human-readable report (A4; Print → Save as PDF gives the PDF)
├── log.jsonl              every activity_log row in scope (+ chain from genesis or last anchor)
├── evidence/<sha256>.*    every referenced file
├── manifest.json          file list with sha256, scope, public key, head hash, signature
└── verify.html            standalone offline verifier (no install)
```

`dossier.html` sections (one self-contained page, no script; the app's Dossier screen opens the same page in a print preview, so "Save as PDF" produces the PDF):
1. **Cover:** teacher, school, subject, classes, period, generation time, head-hash code + QR.
2. **Summary KPIs:**
   - % of the progression covered vs planned, per class
   - sessions delivered / postponed / cancelled
   - assessments run
   - students who received remediation, with average mastery gain
3. **Syllabus coverage:** planned vs actual timeline per class, with reasons for gaps.
4. **Cahier de textes:** date, class, lesson/objectives, note, evidence thumbnails.
5. **Assessments:** each exam version with objectives covered, score distribution (/20), pass rate, item analysis (difficulty, discrimination, flagged items).
6. **Interventions:** group, objectives, sessions, before → after mastery.
7. **Grade changes:** every override with old/new value and reason.
8. **Integrity page:**
   - public-key fingerprint
   - chain length
   - head hash and signature
   - list of past anchors (checkpoint codes and dates)
   - clock anomalies, if any
   - a statement of how to verify it

Options:
- **Pseudonymize students** (S-001, …), with the mapping kept locally.
- Choose the language (fr/ar/en).
- Exclude evidence files above a size limit.

### `verify.html`

A single self-contained file, built like the student runtime. The inspector opens it, drops in the ZIP (or the extracted folder), and gets a green or red report:
- the chain recomputes from the first entry to the head, with no gaps
- the signatures match the public key printed on the PDF
- every evidence file's hash matches its log entry
- the manifest hashes match

- the signing key of the manifest was committed in the log (`key.created`)
- every daily checkpoint signature is valid for the entry it names

Any single changed byte turns the report red and names the failing entry or file. The report is pseudonymized on request; `log.jsonl` is always the untouched chain (internal IDs, class names and answer-file names, but no student names in the planning, grading and support events), because any change would break verification.

## Workload budget

| Teacher action | Extra effort |
|---|---|
| Plan the year | Once per year (import a template, adjust dates) |
| Log a lesson | **1 click** on Today (+ optional note or photo) |
| Assess, grade, remediate | 0, recorded as a side effect |
| Prepare an inspection | **1 click** (Export dossier) |

The UI also shows a **"Dossier readiness"** indicator, e.g. "3 sessions not logged this week". Gaps get fixed while they are still fresh.
