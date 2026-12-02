# Fairmark

[Français](README.md) · **English** · [العربية](README.ar.md)

*Fair grades. Clear evidence.*

Fairmark is an offline teaching and assessment app for schools without reliable internet. It is the rebuild of ExamForger. The teacher plans the year, builds exams from a question bank and hands them out as a single HTML file (USB stick or LocalSend). Students' answer files come back, closed questions are graded at once and open answers by a small AI model on the teacher's own PC. The cahier de textes, syllabus coverage, support groups and every grade change are recorded in a tamper-evident activity log, ready for an inspector.

Everything runs locally: no account, no cloud, no internet needed after installation. The interface is in French, Arabic (right to left) and English.

## What works today

| Area | What the teacher can do |
|---|---|
| **Today** | See today's sessions and log each one in one click, with the lesson suggested from the progression. See sessions still to fill in, coverage per class, grading still waiting, and suggested support groups. |
| **Planner** | Weekly timetable and school calendar (holidays), annual progression per class (auto-spread, copy from another class, Excel import), cahier de textes week by week, curriculum tree (subject → unit → lesson → objective). |
| **Question bank** | 5,000+ questions stay fast: search, filters, rich editor with math (KaTeX), images, fill-in-the-blanks, objectives. |
| **JSON / AI import** | Import dozens of questions at once from a JSON file, for example written by ChatGPT, Claude or Gemini from the instructions Fairmark copies for you. Preview before import, formulas checked (backslashes repaired), images and SVG drawings, duplicates skipped, optional draft exam. A bank exports to the same format for sharing. |
| **Exams** | Build an exam, publish an immutable version, export one self-contained `exam.html` per class (works offline in old browsers, ES2017), print a paper version. |
| **Results** | Import answer files from a folder or USB stick, or let Fairmark watch LocalSend's download folder. Tampered, duplicate or unknown files are reported, never imported. Item analysis, objective mastery, grade adjustments with a required reason, Excel and Massar exports. |
| **AI grading** | A local model grades open answers criterion by criterion, with evidence and feedback. Doubtful grades go to a review list. The teacher can swap models at any time, and a “Check quality” button measures on their PC whether a model grades like them. Gemma 4 E2B suits even 4 GB laptops. A second model can be compared before its grades are adopted. Teacher adjustments always win. |
| **Support** | Groups suggested from results ("6 students below 50 % on AN.2.2"), support sessions, follow-up assessment, before/after mastery. |
| **Students** | Class rosters imported from Massar exports (Arabic headers supported). |
| **Activity log** | Append-only, hash-chained, verifiable in one click. A signing key in Windows Credential Manager signs a checkpoint every day; codes written outside the PC (inspection report, paper cahier) are recorded as anchors. |
| **Inspector Dossier** | One click exports a `.zip`: a printable report (coverage, cahier de textes, assessments, support groups, adjusted grades, AI grading, integrity page), the full signed log, students' answer files as evidence, and `verify.html`, which the inspector opens offline to get a green or red verdict. Students can be pseudonymized in the report. |
| **From ExamForger v1** | One import brings over banks, questions (math and `[blanks]` converted, images), class lists, exams and results, with every grade exactly as in v1, from the ExamForger folder (never modified). |

Status: version 0.10.0, ready for a pilot with a few teachers ([checklist](docs/08-pilot.md)). Open items: code signing of the installer and pilot feedback.

**User guides:** [Français](docs/guide/fr.md) · [العربية](docs/guide/ar.md) · [English](docs/guide/en.md)

## Installing on a teacher's PC

Fairmark is a Windows desktop app distributed as an **installer** (`Fairmark_<version>_x64-setup.exe`, NSIS):

- per-user install: **no administrator rights** needed;
- works offline: the WebView2 runtime installer is embedded for PCs that don't have it;
- data is stored in `%APPDATA%\app.fairmark.teacher\` (database, daily backups, AI models), so reinstalling or updating keeps it.

To move Fairmark to another PC, copy the installer, run it, then copy the `%APPDATA%\app.fairmark.teacher\` folder from the old PC if you want to keep your data.

The installer is not code-signed yet, so Windows SmartScreen may warn the first time: choose *More info → Run anyway*.

### AI model (optional)

Ollama is **not** needed: the AI engine (llama.cpp) is included in the installer. All it takes is a `.gguf` model file, which Fairmark does not download (it never goes online):

1. On a PC with internet, download a model in GGUF format once, **Q4_K_M** version (with LM Studio, or on huggingface.co by searching the model name followed by "GGUF").
2. Bring it to the teacher's PC (USB stick).
3. **Settings → AI grading → Add a .gguf file…**, then **Check quality** (8 reference answers, a few minutes).

| PC | Tier | Examples | Size |
|---|---|---|---|
| 4 GB laptop | Light | **Gemma 4 E2B** (recommended) | 3.2 GB file, ≈ 1.5 GB in memory |
| 8 GB or more | Standard | Gemma 4 E4B, Qwen3 4B | ≈ 2.5–5 GB |

Measured on the reference laptop (Acer Extensa, i5-10210U, 4 GB): Gemma 4 E2B grades in ≈ 27 s per answer with κ 0.91 agreement with the teacher; Gemma 3 1B is faster (17 s) but grades poorly (κ 0.17) and is not recommended.

Fairmark shows whether each model fits the PC's memory. If Ollama is already installed, **Find Ollama models** adds its models in one click.

## Trying it on your own PC

**1. Browser preview (fastest, no Rust needed)**

```bash
pnpm install
pnpm dev
```

Open http://localhost:5173. The preview runs SQLite in memory with demo data (5,000 questions, a curriculum, a class with a timetable and a term of lessons). Data resets on every reload.

**2. Desktop app in development mode**

```bash
node tools/fetch-llama.mjs
pnpm tauri dev
```

This opens the real desktop window with the real database in `%APPDATA%\app.fairmark.teacher\`.

**3. Build the installer**

```bash
node tools/fetch-llama.mjs
pnpm tauri build
```

The installer is written to `apps/teacher/src-tauri/target/release/bundle/nsis/`. Run it like any setup program.

### Requirements for building

- Node 22.13+ (24 recommended) and pnpm 12 (`corepack enable`)
- Rust stable with the MSVC toolchain, plus the Windows SDK (Visual Studio Build Tools)
- WebView2 (already on Windows 10/11)

## Development

| Command | What it does |
|---|---|
| `pnpm test` | All unit tests (grading, log, planning, database, AI scoring, contrast checks) |
| `pnpm typecheck` | Type-check every package and the Svelte app |
| `pnpm dev` | Browser preview with demo data (see above) |
| `pnpm tauri dev` / `pnpm tauri build` | Desktop app / Windows installer |
| `node tools/fetch-llama.mjs` | Fetch the pinned, checksum-verified llama.cpp runtime into `apps/teacher/src-tauri/resources/llama` (not stored in git) |
| `node --experimental-strip-types tools/llm-eval/run.mts --url http://127.0.0.1:8080 --label <name>` | Measure how closely a model grades like the teacher on the golden set |
| `pnpm --filter @fairmark/ui gen` | Regenerate `tokens.css` after editing `tokens.ts` |
| `node tools/release.mjs` | After `pnpm tauri build`: gather the installer, a standalone `verify.html`, the guides and SHA256 checksums in `release/<version>/` |
| `cd apps/teacher/src-tauri && cargo test` | Rust tests (database driver, spreadsheets, files, AI runtime, v1 import) |

AI grading in the browser preview: start a `llama-server` yourself and put `VITE_LLAMA_URL=http://127.0.0.1:8080` in `apps/teacher/.env.development.local`.

### Layout

```
packages/core          pure TypeScript: schemas, grading engine, AI prompts and scoring,
                       hash-chained log, planning and coverage, analytics, i18n (fr/ar/en),
                       inspector dossier, ExamForger v1 conversion
packages/db            SQLite schema, migrations, repositories (tested on node:sqlite)
packages/ui            design tokens (light/dark, AA-checked), base styles, fonts
apps/teacher           SvelteKit SPA + Tauri 2 shell (src-tauri: SQLite driver, files,
                       spreadsheets, llama-server sidecar, signing key, v1 reader)
apps/student-runtime   the exam page students open: one self-contained HTML file
apps/dossier-verifier  verify.html, shipped inside every dossier: offline green/red check
tools/llm-eval         golden set and runner for comparing AI models
tools/v1-fixture       builds a real ExamForger v1 database with v1's own code, for the import tests
tools/bench-v1         benchmark of ExamForger v1 (see the audit)
docs/                  design documents (below)
```

## Documentation

| Doc | Contents |
|---|---|
| [01 · Audit](docs/01-audit.md) | ExamForger v1 findings and measured performance at 5k questions / 500 students |
| [02 · Architecture](docs/02-architecture.md) | Stack, data model, file formats, AI grading pipeline and model library |
| [03 · Traceability](docs/03-traceability.md) | Activity log, hash chain, anchors, Inspector Dossier, event catalogue |
| [04 · Features](docs/04-features.md) | Prioritized feature list |
| [05 · Design system](docs/05-design-system.md) | Tokens, RTL, shell, interaction rules |
| [06 · Brand](docs/06-brand.md) | Name, palette, typography |
| [07 · Roadmap](docs/07-roadmap.md) | Phases 0–8 with exit criteria |
| [08 · Release and pilot](docs/08-pilot.md) | Release build, clean-install and migration checklists, pilot plan |
| [09 · Question files](docs/09-question-files.md) | The `fairmark-questions/1` format, import checks, export |

## License

[GNU GPL v3](LICENSE), like ExamForger.
