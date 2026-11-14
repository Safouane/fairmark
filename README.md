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
