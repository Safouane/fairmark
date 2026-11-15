# 02 · Target architecture

## Goals and constraints

- **Fully offline, air-gapped.** No network at runtime, no CDN, no telemetry. Everything ships in the installer or comes from USB.
- **Hardware:** teacher laptops from 4 GB RAM without a GPU (reference: Acer Extensa 215-51, i5-10210U, 4 GB, 1366 × 768, Windows 11) up to stronger PCs, plus old classroom PCs (assume an ES2017-era Chromium/Firefox). The AI model is swappable to match the machine (see "Model library and swapping").
- **Scale:** about 5k questions, 500 students and dozens of exams per year per teacher. Every UI interaction should take under 50 ms.
- **Languages:** French, Arabic (RTL) and English.
- **Developer:** a single maintainer with Python experience, so the native/systems layer must stay small.

## Stack decision

**TypeScript for all logic and UI, with Tauri 2 as a thin native shell.**

| Concern | Choice | Why |
|---|---|---|
| Desktop shell | **Tauri 2** (WebView2 on Windows) | About a 20 MB installer instead of 100+ MB, native window, no port or browser juggling. Signed MSI/NSIS builds are less likely than PyInstaller binaries to trip antivirus. |
| UI | **Svelte 5 + SvelteKit** (static SPA adapter) | Small runtime and fast updates; the same framework builds the student runtime. |
| Domain logic | **TypeScript `packages/core`** | One grading engine shared by the teacher app and the student HTML, which removes v1's triple implementation (audit D6). |
| Database | **SQLite** via `tauri-plugin-sql` + **Kysely** (typed SQL) | Correct size for one user. Adds FTS5, WAL and online backup. |
| Validation | **zod** | One schema validates authoring, packages, submissions and imports. |
| LLM runtime | **llama.cpp `llama-server` sidecar** (default) or **Ollama**, behind one adapter | Both speak the OpenAI-compatible `/v1/chat/completions` API with JSON-schema-constrained output. |
| Spreadsheets | exceljs | Roster import, results export and Massar grade export. |
| PDF | HTML/CSS print templates printed to PDF through the WebView | No TeX install needed; v1's A4 print design is reused. |
| Rust | Tauri config, plugin wiring, sidecar spawn and keychain access only | Keeps the learning curve flat. |

## Repository layout

```
pnpm workspace
packages/
  core/                 pure TS, no DOM, no IO, 100 % unit-tested
    schema/             zod: QuestionPayload, ExamSnapshot, ExamPackage v1, Submission v1, LogEvent
    grading/            deterministic engine (MCQ single/multi, T/F, matching, blanks, numeric)
    ai/                 prompt builders, response JSON schema, criterion → points post-processing
    log/                canonical JSON, hash chain, checkpoint codes, signature verify
    analytics/          item analysis, mastery, coverage
    i18n/               fr / ar / en messages
  ui/                   design tokens (CSS variables), Svelte components, fonts
apps/
  teacher/              SvelteKit SPA + src-tauri/
  student-runtime/      Svelte → one self-contained exam.html (target es2017)
  dossier-verifier/     Svelte → one self-contained verify.html
tools/
  llm-eval/             golden-set harness for grading prompts and models
  bench-v1/             v1 benchmark (see 01-audit)
```

## Data model (SQLite sketch)

Connection settings: `PRAGMA journal_mode=WAL; foreign_keys=ON; synchronous=NORMAL;` All tables are `STRICT`.
Migrations are versioned. Before each migration and once a day, the app runs `VACUUM INTO 'backups/…'`.

```sql
-- Curriculum (see 03-traceability)
curriculum_nodes(id, parent_id, kind /*subject|unit|lesson|objective*/, code, title, position)

-- Question bank
banks(id, name, subject_node_id)
questions(id, bank_id, type, stem_html, stem_text /*plain, for search & lists*/, payload JSON /*options|pairs|blanks, zod-validated*/,
          points REAL, difficulty, model_answer, rubric_json /*criteria with points*/, revision INT, deleted_at, created_at, updated_at)
question_objectives(question_id, node_id)
tags(id, name) · question_tags(question_id, tag_id)
CREATE VIRTUAL TABLE questions_fts USING fts5(stem_text, tags, content='questions', tokenize='unicode61 remove_diacritics 2');
-- kept in sync with triggers; lists use keyset pagination (WHERE id < ? ORDER BY id DESC LIMIT 50)

-- Exams
exams(id, title, class_scope, settings JSON, status /*draft|published|archived*/, created_at)
exam_items(exam_id, position, question_id, points_override)          -- ordered, replaces CSV string + M2M
exam_versions(id TEXT /*ulid*/, exam_id, n INT, snapshot JSON /*frozen questions + key + points + AI config*/,
              snapshot_sha256, published_at)                           -- immutable

-- People
classes(id, name, school_year) · students(id, class_id, massar_code, last_name, first_name, order_number)

-- Collection & grading
submissions(id, exam_version_id, file_sha256 UNIQUE, raw JSON, duration_s, received_at, device_label)
submission_students(submission_id, student_id)                        -- pair mode
answers(id, submission_id, item_position, response JSON,
        auto_points REAL, ai_points REAL, override_points REAL, override_reason TEXT,
        final_points REAL GENERATED ALWAYS AS (COALESCE(override_points, ai_points, auto_points, 0)) STORED,
        status /*graded|needs_ai|needs_review|reviewed*/)
grading_jobs(id, answer_id, state /*queued|running|done|failed|cancelled*/, attempts, model, request JSON, response JSON,
             error, queued_at, started_at, finished_at)
telemetry_events(submission_id, t, kind, detail)

-- Pedagogy & traceability (detailed in 03)
progressions · lesson_sessions · interventions · intervention_students · evidence_blobs · activity_log
```

Totals, /20 marks and statistics come from **SQL views** over `answers`, not from parsing JSON blobs (audit D8).

## Formats crossing the air gap

### ExamPackage v1 (embedded in `exam.html`)
```jsonc
{
  "format": "examforger.package/1",
  "examVersionId": "01JD…",          // ULID of exam_versions row
  "snapshotSha256": "…",
  "title": "…", "lang": "fr", "durationMin": 60,
  "mode": "BLIND",                    // IMMEDIATE | BLIND | HYBRID
  "settings": { "shuffleItems": true, "shuffleOptions": true, "pairMode": false, "view": "paged" },
  "roster": [{ "id": "s_…", "label": "…", "class": "TC-3" }],
  "items": [{ "pos": 1, "type": "MCQ_SINGLE", "stemHtml": "<p>…pre-rendered KaTeX…</p>", "points": 2,
              "options": [{ "id": "o1", "html": "…" }] }],
  "key": null                         // present only in IMMEDIATE mode
}
```
- Math is **pre-rendered to HTML at export**, so the runtime ships only the KaTeX CSS and fonts (all 20 woff2 files), no KaTeX JavaScript.
- Images are WebP files compressed **once at upload** and stored by hash.
- Blanks are structured (`"blanks": [{ "id": "b1", "accept": ["chat"] }]`); there is no bracket syntax (audit D7).

### Submission v1 (file the student saves)
```jsonc
{
  "format": "examforger.submission/1",
  "examVersionId": "01JD…", "snapshotSha256": "…",
  "students": ["s_…"], "startedAt": "…", "submittedAt": "…", "durationS": 2710,
  "device": "PC-07",                   // optional label typed by teacher at session start
  "answers": { "1": "o3", "2": ["o1","o4"], "5": { "b1": "chat" }, "9": "free text…" },
  "events": [{ "t": 812, "kind": "blur" }],
  "contentSha256": "…"                 // hash of the above for corruption detection
}
```
Filename: `<class>_<order>_<lastname>_<exam>.efsub.json`.

## Exam lifecycle

1. **Draft:** edit freely.
2. **Publish:** creates an immutable `exam_versions` row containing the snapshot, its hash and an activity-log event. Editing a published exam afterwards creates **version n+1**. Every version keeps accepting submissions forever, which fixes audit D1 and D2.
3. **Export:** one `exam.html` per class, prebuilt runtime plus the package JSON (one 1–2 MB file).
4. **Run** (student PC):
   - The student picks their name, then confirms it.
   - Autosave is keyed by `examVersionId + studentId` and kept until the next exam starts on that PC (audit D4, D5).
   - **Save to USB** uses `showSaveFilePicker` when available, otherwise a regular download.
   - The final screen has a **"Save again"** button.
5. **Collect:** "Import folder…" selects a USB stick or folder, and the app walks it recursively:
   - each file is validated with zod and its `contentSha256` checked
   - files are deduplicated by file hash
   - each file is matched to its version
   - everything goes into **one transaction**
   - an **import report** follows: imported / duplicate / unknown version / corrupted / roster mismatch
6. **Grade:** deterministic items are scored at import (milliseconds). Open items create `grading_jobs`.

## LLM grading pipeline

```
answers(needs_ai) ─► grading_jobs(queued) ─► worker (1 at a time, CPU-bound) ─► adapter ─► llama-server / Ollama
                                                     │                                        │
                                       progress events to UI                      JSON (schema-constrained)
                                                     ▼                                        ▼
                                    core/ai.postprocess(criteria scores) ─► ai_points, confidence, needs_review
```

- **Queue:** persistent in SQLite. It resumes after a restart, can be cancelled or paused, and shows a progress bar and ETA. The UI never blocks.
- **Adapter:** `POST /v1/chat/completions` with `response_format: { type: "json_schema", … }`. That covers llama-server natively and Ollama through its OpenAI-compatible endpoint.
  - `temperature: 0`, fixed `seed`.
  - The model is **pre-loaded once per run** and unloaded at the end.
- **Prompt contract:**
  - The system prompt holds the rubric as a list of criteria with points, the model answer and the language.
  - The student answer is wrapped in `<student_answer>` delimiters and declared to be data, not instructions (audit A4).
  - Output schema: `{ criteria: [{ id, met: 0|0.5|1, evidence: "<quote from answer>" }], feedback, confidence }`.
- **Points are computed in code** from `met × criterion.points`. Partial-credit, threshold and leniency rules are applied deterministically (audit A2).
- **Review queue:**
  - confidence below the threshold
  - parse failure (marked `needs_review`, never scored 0; audit A5)
  - a non-empty answer that scored 0
  - optional self-consistency: a second sample disagrees by more than 25 %
- **Model choice:** `tools/llm-eval` runs candidate prompts and models over a golden set of teacher-graded answers (fr/ar/en) and reports MAE, quadratic-weighted kappa and latency.
  - The recommended default stays the best model at **3–4B parameters in Q4 GGUF** (about 2–2.5 GB RAM).
  - Models are installed from USB in Settings.

### Model library and swapping

Teacher PCs range from the 4 GB reference laptop (Acer Extensa 215-51: i5-10210U, 4 GB RAM, about 0.85 GB free in use) to stronger machines that run a 4B model comfortably. The model is therefore a teacher setting, not a fixed choice.

- **Library:** Settings lists every installed model.
  - Local GGUF files imported from USB into `%APPDATA%\…\models\`, each identified by name, size and file sha256.
  - Models already available in Ollama, read from its local model list, when Ollama is installed.
- **Tiers** shown next to each model, from its file size:

  | Tier | Typical size | Fits |
  |---|---|---|
  | Light | 1–1.5B, Q4 (≈ 0.8–1.2 GB) | 4 GB laptops |
  | Standard (recommended) | 3–4B, Q4 (≈ 2–2.5 GB) | 8 GB and more |
  | Large (optional) | 7–8B, Q4 (≈ 4.5–5 GB) | 16 GB and more |

- **Memory check before loading:** the app reads total and free RAM and estimates the model's need (file size + context buffer). It then says one of:
  - "fits", or
  - "tight: close other apps", or
  - "will not fit: try a lighter model".

  The teacher can still try. If loading fails or memory runs out, the run stops cleanly: queued jobs stay queued, and the app suggests the next lighter model.
- **Swapping:** choosing another model unloads the current one and restarts the sidecar with the new file, with no app restart. One model is active for the whole app; an exam can override it, for example a stronger model for essays.
- **Traceability:** every AI grade stores the model name, the model file's sha256 and the prompt version.
  - The review screen and the inspector dossier show which model graded what.
  - Re-grading selected answers, or a whole exam, with another model creates new grading jobs. It never silently overwrites: the teacher compares and keeps one, and teacher overrides always win.
- **Comparison:** `tools/llm-eval` results are stored per model, so Settings can show each installed model's measured agreement with teachers and its speed on this PC. The teacher picks on evidence, not on parameter count.

### How it runs (as built in Phase 5)

- **Runtime:** llama.cpp `llama-server` (pinned CPU build, fetched and checksum-verified by `tools/fetch-llama.mjs`, bundled from `src-tauri/resources/llama`). Rust starts it hidden, bound to `127.0.0.1` on a random port, with one slot (`-np 1`, the smallest KV cache), below-normal CPU priority and `--reasoning off`. It sits in a Windows job object, so it dies with the app even after a crash. A stronger PC can point Settings → Advanced at a GPU (Vulkan/CUDA) build of `llama-server`.
- **Thinking off:** reasoning models (Gemma 4, Qwen3…) otherwise spend the whole token budget thinking and never write the JSON. Requests also send `chat_template_kwargs.enable_thinking = false` (llama-server) or `think: false` (Ollama), and only the reply's `content` is graded, never a reasoning trace.
- **Transport:** the webview reaches llama-server and Ollama through the Rust `llm_http` command, which only accepts `http://127.0.0.1` and `http://localhost`. The CSP is unchanged.
- **Queue:** `ai_runs` (one model over one exam version, purpose `grade` or `compare`) and `grading_jobs` (one per answer, with the points, confidence, criteria decisions, feedback, the raw reply and latency). `answers.ai_job_id` points at the grade in use. Jobs survive restarts (in-flight jobs go back to the queue); a job is retried 3 times; 4 failures in a row pause the run with the reason (often "not enough memory").
- **Memory:** the model is unloaded 90 s after the queue empties, giving the RAM back to Windows. Tiers use the larger of the size in the name and the size implied by the file, because "effective" sizes (Gemma's E2B is a 3.2 GB file) understate the memory needed.
- **Log events:** `ai.model_added`, `ai.model_activated`, `ai.model_removed`, `ai.run_started`, `ai.run_finished`, `ai.run_cancelled`, `ai.run_adopted` (model name, file sha256 as evidence, prompt version, counts). Individual AI grades stay in `grading_jobs`; teacher overrides are logged as before.
- **Measured on the development PC** (CPU only, Gemma 4 E2B Q4_K_M, 4 threads): about 20–25 s per answer with thinking off, against 80 s and no usable answer with thinking on. On the sample golden set (19 answers, fr/ar/en): weighted κ 0.87, mean gap 11 % of the points, 68 % within ±10 %, no unusable reply; where it disagreed it was mostly stricter than the teacher (0 instead of partial credit), and those answers land in the review queue. Report: `tools/llm-eval/reports/`. The sample set is small: replace it with real, anonymized answers before choosing a default model.
- **Measured on the 4 GB reference laptop** (Acer Extensa 215-51, i5-10210U, 3.8 GB, Fairmark open; engine reached through SSH, same flags as the app; reports in `tools/llm-eval/reports/`):

  | Model | Resident memory | Load | Per answer (mean / p95) | κ vs teacher | Verdict |
  |---|---|---|---|---|---|
  | Gemma 3 1B Q4_K_M | ≈ 0.98 GB peak | 4 s | 16.7 s / 21 s | 0.17 (prompt v1), 0.09 (v2) | too unreliable: gives credit to wrong answers |
  | Gemma 4 E2B Q4_K_M (3.2 GB file) | ≈ 1.5 GB | 13 s | 26.7 s / 48 s | **0.91** (prompt v2) | recommended for every PC |

  Gemma 4 E2B's per-layer embeddings stay memory-mapped, so it needs far less RAM than its file size: tiers and the memory check use the "effective" size (E2B) for such models. Prompt v2 (`fairmark-grader/2`) makes the model write the evidence and a short check before its verdict (grammar-constrained output follows the schema's field order); it raised Gemma 4 E2B from κ 0.87 to 0.91 but cannot rescue a 1B model.
- **Quality check in Settings:** every model can be checked on the teacher's own PC against 8 reference answers (right, partial and wrong, fr/ar/en). The verdict ("grades like the teacher" / "fair" / "unreliable") is logged (`ai.model_checked`) and shown before grading starts, so a weak model is caught before it grades students.

## Packaging and data

- Tauri NSIS installer with the **WebView2 offline installer embedded** (for air-gapped Windows 10 machines). No admin rights needed for a per-user install.
- Data lives in `%APPDATA%\<App>\`: `app.db`, `blobs/`, `backups/`, `models/`, `logs/`.
- The `llama-server` binary and its DLLs ship as Tauri resources (`llama/`). Model files are not bundled.
- A one-time import from v1 (`db.sqlite3`) is described in `07-roadmap.md`, Phase 8.
