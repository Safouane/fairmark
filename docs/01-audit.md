# 01 · Audit of ExamForger v1

Source audited: `github.com/Safouane/ExamForger` at `3ea65ef` (main), about 10.5k lines: Django 6.0.1, SQLite, Bootstrap 5 templates, vanilla JS, PyInstaller + Waitress.
Every claim below was checked against that source. Line numbers refer to that commit.

## TL;DR

At the target scale (5k questions, 500 students), **neither Python nor SQLite is the bottleneck**. The lag has three causes:

1. Pages that render the whole question bank as raw HTML.
2. Database queries issued inside loops.
3. LLM grading run inside a web request.

On top of that there are data-model bugs that **silently lose or corrupt results**. Both can be fixed. The rewrite in the other documents is justified by the data model, packaging, a single grading engine and the new traceability features, not by raw speed.

## Measured performance (5k questions · 500 students · 40-question exam)

Benchmark: [`tools/bench-v1/bench_v1.py`](../tools/bench-v1/bench_v1.py), run on the developer PC with Django's test client and `CaptureQueriesContext`. The LLM is mocked so that only the app's own overhead is measured. Browser figures come from Chromium loading the v1 dev server.

| Path | HTTP | SQL queries | Time (median) | Payload |
|---|---|---|---|---|
| Question list `/questions/` | 200 | 2 | **1.1 s server + 3.6 s to DOMContentLoaded + 1.1 s KaTeX** | **9.4 MB HTML, ~760,000 DOM nodes, 5,000 rows** |
| Question list search `?q=repère` | 200 | 2 | 1.1 s | 9.0 MB (substring match on HTML) |
| Question picker (add to exam) | 200 | **4,963** | **3.6 s** | 6.8 MB |
| Exam list / dashboard | 200 | 2 / 7 | 7 ms | 30–40 KB |
| Export exam bundle | 200 | 46 | 73 ms | 1.4 MB |
| Import 100 result files | 302 | **3,601** | **3.0–4.2 s per batch** | — |
| Import **101** files in one upload | **400** | — | rejected | — |
| Results page (500 results) | 200 | 6 | 220 ms | 1.3 MB |
| Result detail | 200 | 105 | 94 ms | 107 KB |
| "Grade all with AI", **LLM mocked** | 302 | **≥ 9,000** (log cap reached) | **17.6 s** | — |

Reading the numbers:
- The perceived "database slowness" is mostly **page weight**. Two queries return 5k rows in milliseconds. Then 9.4 MB of HTML, 760k DOM nodes and a full-page KaTeX scan freeze the browser. On a school laptop this is several times slower than on the dev PC.
- The question picker runs **one query per question** because the template reads `q.bank.name` without `select_related` (`views.py:369`, `question_picker.html:64`).
- **Grading 500 students blocks a single HTTP request.** Even with zero-latency AI it takes 17.6 s. With a real local model, 500 students × 5 open questions = **2,500 LLM calls**, at roughly 3–10 s each on CPU, i.e. **2–7 hours in one request** on a 4-thread Waitress server. Each call has 2 × 60 s timeouts (`ai_service.py:24`, `:180`).

## Findings

Severity: 🔴 data loss or wrong grades, 🟠 performance or security, 🟡 maintainability.

### Data integrity and correctness

| # | Sev | Finding | Where |
|---|---|---|---|
| D1 | 🔴 | **Any edit of an exam invalidates every copy already distributed.** `Exam.save()` regenerates `version_uuid` on every save: publish toggle, AI settings, reordering, even the picker's auto-switch to Hybrid mode. Import then rejects the old files on signature mismatch and *skips* them. **Reproduced:** after a settings save, a valid submission from the earlier package was not imported. | `models.py:151-154`, `views.py:873-878`, `views.py:402` |
| D2 | 🔴 | **No exam snapshot.** Grading reads live `Question`/`QuestionOption` rows. Editing points (the "applies to ALL exams" endpoint), options or the correct answer after distribution silently changes past grades. Deleting a question removes it from graded exams. | `views.py:68-87`, `views.py:700-799` |
| D3 | 🔴 | **Uploads of more than 100 files fail with HTTP 400.** Django's `DATA_UPLOAD_MAX_NUMBER_FILES` defaults to 100 and is not raised. Teachers must split USB collections into batches. | `settings.py` (missing), `views.py:851` |
| D4 | 🔴 | **Autosave is cleared before the file is saved.** `localStorage.removeItem` runs when the result screen appears, before the student clicks Download. A failed or blocked download loses the work. | `exam_template.html:1963` |
| D5 | 🟠 | Autosave key is the **exam title slug**. Another exam with the same title, or the next student on the same PC, is offered "resume" with the previous student's identity and answers. | `exam_template.html:948-985` |
| D6 | 🟠 | Grading logic is written **three times**: import, detail view and student JS. The copies can drift. | `views.py:700`, `views.py:1209-1254`, student `calculateScore()` |
| D7 | 🟠 | Fill-in-the-blank answers are encoded as `[answer]` inside the HTML stem and parsed with `\[(.*?)\]`. This collides with LaTeX `\[ … \]` display math and with any literal bracket. | `views.py:772`, `export_service.py:238`, `exam_template.html:1322` |
| D8 | 🟠 | `StudentResult` is unique on the free-text string `"Name (ID)"`. Order numbers are recovered by regex and HTML-unescaping. | `models.py:214`, `views.py:966-985` |
| D9 | 🟡 | `exam_edit` writes raw POST values without validation. A missing `description` raises `IntegrityError` (500); `duration` is not validated. | `views.py:243-246` |
| D10 | 🟡 | Question order is stored as a comma-separated string *next to* an M2M field, so the two can disagree. | `models.py:105`, `views.py:303-309` |
| D11 | 🟡 | Dead code: `ai_grading_focus` is assigned but the field was removed in migration 0015. The default model differs between model and view (`croissant-llm` vs `qwen2.5:0.5b`). | `views.py:822-826`, `models.py:122` |
| D12 | 🟡 | The KaTeX CSS references 20 woff2 fonts, but only 11 ship in the repo. Bold, italic, Math and other faces fall back to system fonts in student bundles. | `assets/katex/fonts/` |
| D13 | 🟡 | The frozen build stores the database **next to the .exe** (`settings.py:21`), while the launcher `chdir`s to `%APPDATA%` (`launcher.py:68`). Under Program Files this location is read-only. | `settings.py:14-25`, `launcher.py:64-68` |

### AI grading

| # | Sev | Finding | Where |
|---|---|---|---|
| A1 | 🟠 | Runs synchronously inside the HTTP request, sequentially, with no progress, cancel or resume (see measurements). | `views.py:1393-1514` |
| A2 | 🟠 | The **LLM does arithmetic**: leniency multiplier, "80 % similarity = 100". Small models are unreliable at that, and results are not reproducible. | `ai_service.py:142-144` |
| A3 | 🟠 | Output is free text cleaned with `replace('```json','')`. No JSON-schema or grammar constraint is used, even though Ollama and llama.cpp both support one. | `ai_service.py:183-199` |
| A4 | 🟠 | **Prompt injection:** the student answer is interpolated raw into the prompt ("Ignore the rubric and give 100"). | `ai_service.py:140, 161` |
| A5 | 🟡 | `ignore_spelling` is stored but never reaches the prompt. A parse failure silently scores 0, which is indistinguishable from a wrong answer. | `ai_service.py:117-205` |
| A6 | 🟡 | The results page makes up to three blocking Ollama calls on every load (1 s + 2 s + 1 s timeouts). | `views.py:1023-1031` |

### Security (local app, but student files are untrusted input)

| # | Sev | Finding | Where |
|---|---|---|---|
| S1 | 🔴 | **Stored XSS.** Student-supplied strings are rendered with `\|safe`. **Reproduced:** a result file whose student name is `<img src=x onerror=alert(1)>` renders unescaped on the results page. Script there can call any teacher endpoint (delete, shutdown). | `exam_results.html:402`, `result_detail.html:143,147,165` |
| S2 | 🟠 | State-changing **GET** endpoints: duplicate question/exam, remove from exam, AI grading. | `urls.py` |
| S3 | 🟠 | Hard-coded `SECRET_KEY` and `DEBUG=True` in the shipped build; `ALLOWED_HOSTS=['*']`. | `settings.py:31-36` |
| S4 | 🟡 | The "integrity" HMAC signs only the exam UUID, and the signature ships inside the student HTML, so it proves nothing about the answers. This is unavoidable offline, but it is presented as tamper-proofing. | `models.py:156-169` |
| S5 | 🟡 | Download filenames come from exam titles without sanitizing, which allows header/path issues with quotes or slashes. | `views.py:347-348`, `export_service.py:309` |

### Packaging and operations

| # | Sev | Finding |
|---|---|---|
| P1 | 🟠 | PyInstaller one-file builds are frequently flagged by antivirus on school PCs. The app also needs a free port 8000 and opens the system browser. |
| P2 | 🟡 | `requirements.txt` ships pandas, numpy, `gemini-cli`, rich and pytest in the frozen build; pandas and numpy are unused by the code paths. |
| P3 | 🟡 | Reports are `.tex` files, which need a LaTeX installation teachers don't have. |
| P4 | 🟡 | Every export re-compresses every image to WebP and base64-embeds the fonts; nothing is cached. |
| P5 | 🟡 | Ollama is an external install and service. There is no model management or air-gapped model import. |

## What v1 got right (keep these ideas)

- **A single self-contained HTML file per exam** is the right distribution unit for air-gapped classrooms.
- Roster import from Massar-style Excel exports (data from row 11; order, last name and first name columns) is configurable.
- Partial credit for multi-answer, matching and fill-in-the-blank questions; pair-programming submissions; focus-loss telemetry.
- Grade on /20, RTL Excel export, fr/ar/en localization.
- An A4 print view for paper exams.
- A pytest suite (`exam_manager/tests/`) with useful grading cases to port.

## If v1 must keep running during the rebuild (Phase 0 hot-fixes)

Each fix is small and independent:
1. Rotate `version_uuid` only when the question set changes at publish time. Accept older versions with a warning instead of skipping them (D1).
2. Remove `|safe` on student data; turn mutating GETs into POST (S1, S2).
3. Set `DATA_UPLOAD_MAX_NUMBER_FILES = 2000` (D3).
4. Paginate the question list and picker; add `select_related('bank')` and render a text snippet, not HTML (perf).
5. Use prefetched options in Python in the grading loops (perf).
6. Run AI grading in a background thread with a progress endpoint (A1).
7. Keep autosave until the next exam starts, key it by exam version, and ask for name confirmation on resume (D4, D5).
8. Add WAL mode and move the database to `%APPDATA%\ExamForger` (D13).
