# 07 · Roadmap

Sequenced for one developer. Every phase ends with something usable and testable.
The **activity log exists from Phase 1**: every later feature emits events into it from the start, so traceability is never retrofitted.

| Phase | Scope | Exit criteria | Size |
|---|---|---|---|
| **0. Stabilize v1** (optional, only if teachers use v1 during the rebuild) | The 8 hot-fixes listed at the end of `01-audit.md` | v1 tests pass; `tools/bench-v1` shows picker < 300 ms, list paginated, 500-file import OK, late submissions accepted, XSS escaped | ~1 week |
| **1. Foundations + brand** | Fairmark trademark-checked; app id, installer and data folder named `Fairmark`; pnpm monorepo; Tauri 2 shell; `packages/ui` tokens, both themes, RTL, fonts; `packages/core` zod schemas + **deterministic grading engine** (port the cases in v1 `tests/test_grading_pytest.py`, `test_integrity.py`); SQLite migrations, WAL, backups; **activity_log + hash chain + verify** | Vitest green; AA contrast test in CI; tampering a log row makes verification fail; app boots on a clean Windows VM | M–L |
| **2. Authoring + curriculum** | Banks and questions CRUD; type-specific editors with structured blanks/pairs; math preview; image pipeline; FTS search; virtualized lists; curriculum tree; objective tagging; Massar roster import | With 5k seeded questions: list scroll and search < 50 ms; editor round-trips every type | L |
| **3. Publish + student runtime** | `exam_versions` snapshots; single-file runtime (es2017), pre-rendered math; autosave keyed by version + student; Save to USB; IMMEDIATE/BLIND/HYBRID; shuffle; pair mode; print view | Runtime works offline in old Chromium and Firefox (ES2017 baseline); bundle < 1.5 MB without images; kill the browser mid-exam → resume works | L |
| **4. Collection + results + analytics** | Folder/USB import with report; grading at import; results and /20 views; item analysis; mastery; overrides with required reasons; Excel and Massar export; PDF reports | 500 submissions import and grade in < 5 s; import report covers duplicate, corrupt and unknown-version cases | M–L |
| **5. LLM grading** | llama-server sidecar + Ollama adapter; persistent job queue with progress, pause and resume; criterion prompts with JSON schema; review queue; `tools/llm-eval` golden set (fr/ar/en) and default model selection; **model library**: import GGUF from USB, list Ollama models, light/standard/large tiers, RAM check before loading, swap without restart, per-exam override, model + file hash + prompt version stored on every AI grade, re-grade with another model and compare | UI stays responsive during a 2,500-answer run; restart mid-run resumes; agreement with teachers reported (MAE, weighted κ) per model; on the 4 GB reference laptop a light (1–1.5B) model completes a run, on an 8 GB+ PC a standard (3–4B) model does; switching models needs no app restart and an out-of-memory load fails cleanly | L |
| **6. Planner + Today + interventions** | Timetable; progression import and edit; generated sessions; Today dashboard; one-click delivered; coverage; suggested remediation groups; follow-up mastery | A week of teaching logged in < 2 min/day by a pilot teacher; coverage matches the manual count | L |
| **7. Inspector Dossier** | PDF + ZIP + `verify.html`; daily checkpoints and codes; anchors; pseudonymization; readiness indicator | Changing any byte in the ZIP → verifier red and names the entry; a clean export → green; export < 30 s for a full year | M |
| **8. Migration + release** | Importer from v1 `db.sqlite3`: banks, questions (`[blank]` → structured, options → payload), students, exams → v1 snapshot, `StudentResult.submission_data` → submissions/answers; installer with offline WebView2; fr/ar/en user guide; pilot with 3–5 teachers | A real v1 database round-trips with grades unchanged; clean offline install; pilot feedback triaged | M |

After the release: P2 features from `04-features.md` in priority order, then the P3 bets driven by pilot feedback.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Teacher PCs differ widely (4 GB laptops to stronger PCs) | Swappable models in tiers with a RAM check; light model for 4 GB machines; agreement measured per model so the choice is evidence-based |
| A small local LLM grades inconsistently in Arabic | Criterion-based prompts + JSON schema + review queue; `llm-eval` gates the default model; teachers always see the evidence quotes |
| Old classroom browsers break the runtime | ES2017 build target; CI smoke test in an old Chromium; no modern-only CSS (container queries, `:has`) in the runtime |
| WebView2 missing on air-gapped Windows 10 | Embed the offline WebView2 installer |
| Teachers stop logging lessons | One-click Today flow; readiness nudges; most events are automatic anyway |
| Overstating the strength of the tamper evidence | Documented as "tamper-evident once anchored"; anchors built into the inspection flow |
| Rust unfamiliarity | Rust limited to Tauri glue; all logic in TS |

## Immediate next steps

1. Name chosen: **Fairmark**. Run the formal trademark check (OMPIC, EUIPO, WIPO; classes 9/41/42), paying particular attention to the existing "Fair Marks" teacher grading app. **Forgemark** is the fallback.
2. Decide whether Phase 0 is needed, i.e. whether teachers use v1 this school year.
3. Start Phase 1: monorepo scaffold, tokens and themes, core schemas, grading engine with the ported v1 test cases, SQLite schema and the activity log.
