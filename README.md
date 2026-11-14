# Fairmark: the next generation of ExamForger

*Fair grades. Clear evidence.*

Planning repository for rebuilding ExamForger as an offline, local-first assessment and teaching-evidence app for air-gapped schools.

| Doc | Contents |
|---|---|
| [01 · Audit](docs/01-audit.md) | v1 findings with file:line references and measured performance at 5k questions / 500 students |
| [02 · Architecture](docs/02-architecture.md) | Tauri 2 + TypeScript + SQLite, data model, package/submission formats, LLM grading pipeline |
| [03 · Traceability](docs/03-traceability.md) | Automatic activity log, hash chain, anchors, one-click Inspector Dossier, offline verifier |
| [04 · Features](docs/04-features.md) | Prioritized feature list (P1–P3) |
| [05 · Design system](docs/05-design-system.md) | Tokens (light/dark, AA-checked), RTL, shell, Today dashboard, interaction rules |
| [06 · Brand](docs/06-brand.md) | Fairmark decision, the 13 name options by tone, palettes, fonts and screening |
| [07 · Roadmap](docs/07-roadmap.md) | Phases 0–8 with exit criteria and risks |

`tools/bench-v1/bench_v1.py` reproduces the v1 measurements. Usage: `python bench_v1.py <path-to-v1-checkout>` in a venv with Django 6.0.1, openpyxl, pillow and requests. **It deletes and recreates `db.sqlite3` in that checkout.**

## Development

```
packages/core     grading engine, schemas, hash-chained activity log, i18n   (pure TS)
packages/db       SQLite schema, migrations, transactional store             (tested on node:sqlite)
packages/ui       Fairmark tokens (light/dark, AA-checked), base styles, fonts
apps/teacher      SvelteKit 3 SPA + Tauri 2 shell (src-tauri: rusqlite driver, backups)
apps/student-runtime  the exam page students open: one self-contained HTML file, ES2017, offline CSP
tools/llm-eval    golden set + runner: how closely a local model grades like the teacher
```

Requirements: Node 22.13+ (24 recommended), pnpm 12. The desktop shell also needs Rust (stable, MSVC toolchain) and WebView2.

| Command | What it does |
|---|---|
| `pnpm install` | Install workspace dependencies |
| `pnpm test` | All unit tests, including the WCAG contrast test for every token pair |
| `pnpm typecheck` | Type-check every package and the Svelte app |
| `pnpm dev` | Teacher UI in a browser, in preview mode: SQLite WASM in memory with 5,000 demo questions, a demo curriculum and a sample Massar import (data resets on reload; never in production builds) |
| `pnpm tauri dev` | Desktop app with the real SQLite database (needs Rust) |
| `pnpm tauri build` | Windows installer (NSIS, per-user, offline WebView2 bootstrapper) |
| `pnpm --filter @fairmark/ui gen` | Regenerate `tokens.css` after editing `tokens.ts` |
| `node tools/fetch-llama.mjs` | Fetch the pinned llama.cpp runtime (checksum-verified) into `apps/teacher/src-tauri/resources/llama`; needed before `pnpm tauri build` |
| `node --experimental-strip-types tools/llm-eval/run.mts --url http://127.0.0.1:8080 --label <name>` | Grade the golden set with a running llama-server (or `--kind ollama --model <tag>`) and write an agreement report |

Data lives in `%APPDATA%\app.fairmark.teacher\` (`fairmark.db`, `backups\`, `models\`).

AI grading in the browser preview: start a `llama-server` by hand and put `VITE_LLAMA_URL=http://127.0.0.1:8080` in `apps/teacher/.env.development.local`.
