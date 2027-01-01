<div align="center">

<p>
  <a href="README.md"><img src="docs/assets/lang-fr.svg" alt="Français" height="36"></a>
  <a href="README.ar.md"><img src="docs/assets/lang-ar.svg" alt="العربية" height="36"></a>
  <a href="README.en.md"><img src="docs/assets/lang-en-active.svg" alt="English" height="36"></a>
</p>

<img src="docs/assets/logo.svg" alt="Fairmark" width="72" height="72">

# Fairmark

**Fair grades. Clear evidence.**

*A free, **100% offline** teaching and assessment desktop app for schools — no account, no subscription, and no internet connection required.*

<p>
  <a href="https://github.com/Safouane/fairmark/releases/latest/download/Fairmark-Setup-Windows-x64.exe">
    <img src="docs/assets/download-en.svg" alt="Download Fairmark for Windows (Free)" width="380">
  </a>
</p>

<p>
  <sub>Windows 10 / 11 (64-bit) · No administrator rights required · <a href="https://github.com/Safouane/fairmark/releases/latest">All release files &amp; offline <code>verify.html</code></a></sub>
</p>

</div>

---

Fairmark is a desktop application built for schools without reliable internet (the ground-up rebuild of ExamForger). Teachers plan the school year, build exams from a question bank, and hand them out as a **single self-contained HTML file** (USB stick or LocalSend). Students’ answer files come back: closed questions are graded instantly, and open-ended answers can be graded by a small local AI model directly on the teacher’s PC. Lesson logs (*cahier de textes*), syllabus coverage, support groups, and every grade adjustment are recorded in a **tamper-evident activity log**, ready for inspection.

Full interface in **French**, **Arabic (RTL)**, and **English**.

**Full teacher user guides:** [Français](docs/guide/fr.md) · [العربية](docs/guide/ar.md) · [English](docs/guide/en.md)

---

## Install Fairmark (3 Simple Steps)

You do **not** need a GitHub account, coding knowledge, or administrator rights.

1. **Download the installer** by clicking the **“Download Fairmark for Windows”** button above.
   Your browser saves **`Fairmark-Setup-Windows-x64.exe`** into your *Downloads* folder.
2. **Double-click** `Fairmark-Setup-Windows-x64.exe` to start setup.
   - > **Windows SmartScreen warning:** Fairmark is free open-source software and its installer is not code-signed yet. If Windows shows a blue *“Windows protected your PC”* screen, click **More info**, then click **Run anyway**.
3. **Follow the wizard** (Next → Install). A **Fairmark** shortcut is added to your Desktop and Start Menu. After installation, **no internet connection is ever needed** (the offline WebView2 installer is bundled inside).

> **Where is my data stored?**
> Everything stays locally on your computer in `%APPDATA%\app.fairmark.teacher\` (database, automatic daily backups, and optional AI models). Updating or reinstalling Fairmark **never erases your data**.

---

## Quick Start (5-Minute Example)

Here is how to run your first offline exam:

1. **Import your classes**: open **Students → Import from Massar** and pick your Massar Excel export (Arabic headers are recognized automatically).
2. **Add questions**: open **Question bank** and create questions (MCQ, true/false, fill-in-the-blanks, math formulas, images) — or import dozens at once via **Import…** (JSON format).
3. **Create and export an exam**: open **Exams → New exam**, add your questions, click **Publish version**, then **Export for a class**. Fairmark generates one standalone `.html` file.
4. **Run the exam in class**: copy that `.html` file to student computers (USB stick) and open it in any browser. Each student selects their name, answers, and saves their answer file (`.efsub.json`).
5. **Grade and export to Massar**: collect the files (USB stick or **LocalSend**), click **Results → Import folder**, review /20 scores and item analysis, and click **Marks for Massar** for a ready-to-use Excel sheet.

---

## Key Features

| Area | What the teacher can do |
|---|---|
| **Today** | See today’s scheduled sessions and log each in one click with the planned lesson, track syllabus coverage per class, pending grading, and suggested support groups. |
| **Planner** | Weekly timetable, school calendar (holidays), annual progression per class (auto-spread, copy, Excel import), weekly lesson log (*cahier de textes*), and curriculum tree (subject → unit → lesson → objective). |
| **Question bank** | Smooth even with 5,000+ questions: instant search, filters, rich editor with math formulas (KaTeX), images, fill-in-the-blanks, and curriculum objectives. |
| **JSON / AI import** | Import dozens of questions at once from a JSON file (for example generated with ChatGPT, Claude, or Gemini using the instructions Fairmark copies for you), with live preview, formula checks, images/SVG, and duplicate detection. |
| **Offline exams** | Publish immutable versions, export one standalone `exam.html` per class (works offline even on older browsers, ES2017), or print a paper version. |
| **Results & Paper exams** | Import from folder/USB or receive automatically via LocalSend (tampered or duplicate files are rejected), fast keyboard grid for paper exams, grade adjustments with required reason, Excel and Massar exports. |
| **Optional local AI grading** | A local model (powered by bundled `llama.cpp` — no Ollama required) grades open answers criterion by criterion. Runs even on 4 GB RAM laptops (e.g. **Gemma 4 E2B**). Teacher adjustments always win. |
| **Support groups** | Automatically suggests remediation groups from results (*“6 students below 50% on AN.2.2”*), tracks support sessions, and measures before/after mastery. |
| **Students (Massar)** | Direct class roster import from Massar Excel files, updating existing students cleanly by Massar code without duplicates. |
| **Tamper-evident log & Inspector Dossier** | Hash-chained activity log with Windows Credential Manager signing key and daily checkpoints. One click exports a `.zip` dossier with printable report, evidence files, and standalone `verify.html` (offline green/red verdict). |
| **ExamForger v1 migration** | One-click import from your existing ExamForger folder (never modified), preserving all banks, images, classes, exams, and exact grades. |

---

## Frequently Asked Questions (FAQ)

**Is Fairmark free? Do I need an account?**
Yes, Fairmark is 100% free and open source (GNU GPL v3). No account, registration, or internet connection is required.

**Why does Windows show a blue SmartScreen warning during installation?**
Windows shows this warning for all free open-source apps that have not purchased a commercial code-signing certificate. Click **More info → Run anyway** to proceed. You can also verify the file’s integrity using `SHA256SUMS.txt` on the [Releases page](https://github.com/Safouane/fairmark/releases/latest).

**Is AI grading required? Do I need to install Ollama?**
No. Fairmark works completely without AI (all closed question types and paper-exam entry work out of the box). If you want local AI grading for open answers, **Ollama is not required** — the `llama.cpp` engine is already built in. Simply add a `.gguf` model file (recommended: **Gemma 4 E2B Q4_K_M**, even on 4 GB laptops) under **Settings → AI grading**.

**How do I move my data to another computer?**
Install Fairmark on the new PC, then copy the `%APPDATA%\app.fairmark.teacher\` folder from the old PC to the new one.

**Is Fairmark available for macOS or Linux?**
The ready-to-install desktop package is currently built for **Windows 10/11 (64-bit)**. Student exam files (`exam.html`) and the inspector dossier verifier (`verify.html`) work offline in **any browser** on Windows, macOS, Linux, or Chromebook.

---

<details>
<summary><strong>For Developers (Build from source, tests, and architecture)</strong></summary>

### Prerequisites

- Node.js 22.13+ (24 recommended) and pnpm 12 (`corepack enable`)
- Rust stable (MSVC toolchain + Windows SDK on Windows)
- WebView2 (preinstalled on Windows 10/11)

### Fast browser preview (no Rust needed)

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173`. The preview runs in-memory SQLite WASM with demo data (5,000 questions, a curriculum, a class, and a timetable) that resets on reload.

### Desktop app & Windows installer

```bash
node tools/fetch-llama.mjs   # fetch pinned, SHA-256-verified llama.cpp binaries
pnpm tauri dev               # launch desktop app in development mode
pnpm tauri build             # build the Windows NSIS installer
node tools/release.mjs       # assemble Fairmark-Setup-Windows-x64.exe, verify.html, guides, and SHA256SUMS.txt
```

### Common commands

| Command | Purpose |
|---|---|
| `pnpm test` | All unit tests (grading, log, planning, database, AI scoring, WCAG AA contrast checks) |
| `pnpm typecheck` | Type-check all workspace packages and the Svelte app |
| `pnpm --filter @fairmark/teacher build` | Build student runtime (ES2017), dossier verifier, and teacher UI |
| `pnpm --filter @fairmark/ui gen` | Regenerate `tokens.css` after editing `tokens.ts` |
| `cd apps/teacher/src-tauri && cargo test --locked` | Rust tests (SQLite driver, spreadsheets, files, AI runtime, v1 import) |

### Repository layout

```text
packages/core          pure TypeScript: schemas, grading engine, AI prompts, hash-chained log,
                       planning, analytics, i18n (fr/ar/en), inspector dossier, v1 import
packages/db            SQLite schema, migrations, repositories
packages/ui            design tokens (light/dark, WCAG AA), styles, OFL fonts
apps/teacher           SvelteKit SPA + Tauri 2 shell (src-tauri: SQLite, files, Excel, llama-server)
apps/student-runtime   standalone student exam page (single HTML file, ES2017)
apps/dossier-verifier  standalone verify.html for offline dossier verification
tools/                 fetch-llama.mjs, release.mjs, llm-eval, v1-fixture, bench-v1
docs/                  user guides (fr/ar/en) and design documents (01–09)
```

### Design documents

- [01 · Audit](docs/01-audit.md) · [02 · Architecture](docs/02-architecture.md) · [03 · Traceability](docs/03-traceability.md)
- [04 · Features](docs/04-features.md) · [05 · Design system](docs/05-design-system.md) · [06 · Brand](docs/06-brand.md)
- [07 · Roadmap](docs/07-roadmap.md) · [08 · Release and pilot](docs/08-pilot.md) · [09 · Question files](docs/09-question-files.md)

</details>

---

## Contact

[SAF1](mailto:safouane.boudakkou@taalim.ma)

## License

Licensed under [GNU GPL v3](LICENSE).
