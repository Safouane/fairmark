# 09 · Question files (`fairmark-questions/1`)

A question file holds many questions at once. It is written by an AI from the instructions the app copies (**Bank → Import… → Copy the AI instructions**), by hand, or by Fairmark itself (**Export as JSON**). The same file imports into a bank, and can also prepare a draft exam.

Code: `packages/core/src/exchange/` (format, conversion, LaTeX repair, export, AI instructions), `packages/db/src/repos/exchange.ts` (import in one transaction, duplicate index, bank export), `apps/teacher/src/lib/question-import.ts` and `routes/bank/import` (files, pictures, preview).

## File

```json
{
  "format": "fairmark-questions/1",
  "language": "fr",
  "bank": "Dérivation – 2BAC",
  "questions": [ … ],
  "exam": { "title": "Contrôle n°2", "durationMin": 55 },
  "images": { "fig1.png": "data:image/png;base64,…" }
}
```

Only `questions` is required; a bare list of questions is accepted too. The file may be wrapped in an AI answer (```` ```json ```` fences, text before or after): the JSON is taken out of it.

| Field | Meaning |
|---|---|
| `language` | `fr`, `ar` or `en`: true/false labels and the draft exam's language. Default: the interface language. |
| `bank` | Suggested destination bank (an existing bank with the same name is preselected, otherwise a new one). Ignored when the import is opened from inside a bank (**Import into this bank…**): the questions are added to that bank. A question may carry its own `bank` (files with several banks): **Banks named in the file** creates or completes each bank by name, any letter case. |
| `exam` | When present, the import also offers to create a draft exam with the questions, in file order. |
| `exams` | Several draft exams, each `{ "title", "durationMin", "series", "items": [{ "key", "points" }] }`: questions named by their `key`, in that order, with optional points (else the question's own). Exams sharing a `series` (max 64 characters) are parallel papers of one test (A/B, OFF/SEC1/BL1…): their results can be exported merged. When `exam` is present too, it comes first and takes every question. |
| `curriculum` | Curriculum nodes the questions refer to: `[{ "code", "kind", "parent", "title" }]`, `kind` = `subject` / `unit` / `lesson` / `objective`, `parent` = the parent's code (`null` for a subject), parents listed before children. |
| `images` | Pictures embedded in the file (used by Fairmark's export), by file name or sha256. |

All three (`exams`, `curriculum`, a question's `key`) are optional: older files read as before.

### Kit files: curriculum, keys and parallel papers

A LaTeX kit (or any tool) can send its item bank with the papers it printed:

```json
{
  "format": "fairmark-questions/1",
  "language": "fr",
  "bank": "3APIC – Loi d'Ohm",
  "curriculum": [
    { "code": "3APIC", "kind": "subject", "parent": null, "title": "Physique-Chimie 3APIC" },
    { "code": "3A-U2", "kind": "unit", "parent": "3APIC", "title": "Électricité" },
    { "code": "3A-U2-P04", "kind": "lesson", "parent": "3A-U2", "title": "La loi d'Ohm" },
    { "code": "3A-U2-P04.O1", "kind": "objective", "parent": "3A-U2-P04", "title": "Énoncer la loi d'Ohm" }
  ],
  "questions": [
    { "key": "3A-U2-P04-Q01", "type": "single", "text": "La loi d'Ohm s'écrit :", "options": [{ "text": "$U = R \\times I$", "correct": true }, { "text": "$U = \\frac{R}{I}$", "correct": false }], "objectives": ["3A-U2-P04.O1"] },
    { "key": "3A-U2-P04-Q02", "type": "truefalse", "text": "La résistance s'exprime en ohms.", "answer": true, "objectives": ["3A-U2-P04.O1"] }
  ],
  "exams": [
    { "title": "Test 3A – Sujet A", "durationMin": 30, "series": "3A-MOW-TEST", "items": [{ "key": "3A-U2-P04-Q01", "points": 2 }, { "key": "3A-U2-P04-Q02", "points": 1 }] },
    { "title": "Test 3A – Sujet B", "durationMin": 30, "series": "3A-MOW-TEST", "items": [{ "key": "3A-U2-P04-Q02", "points": 1 }, { "key": "3A-U2-P04-Q01", "points": 2 }] }
  ]
}
```

A complete example that imports with no error: `packages/core/src/exchange/fixtures/kit-pack.json`.

- **`key`**: a question's name in the file (unique; a repeated key refuses the later question). Keys are not stored: on a second import the questions are recognised by their content (duplicates).
- **Curriculum** (`exchange/curriculum.ts`): codes match the teacher's curriculum without letter case. A known code is reused; a different title is shown and updated only if **Update titles** is ticked. A code that exists with another kind or under another parent is a conflict: the import is blocked until the file is fixed. New nodes go after their siblings. Questions linked to new objectives resolve without the *unknown objective* warning.
- **Exams**: one draft exam per entry, ticked in a list. An exam whose key is not in the file, or whose question is left out (error, unticked), is unticked and cannot be created. An exam with the same title and series as one already in Fairmark is not created again (notice). `series` is kept on the exam settings (editable in the exam builder) but never copied into published versions, so snapshot hashes do not change.
- Everything (nodes with `curriculum.node_created` / `node_updated` and `fromFile`, questions, exams with `exam.created` / `exam.items_changed`) is written in **one** transaction: a bad reference rolls all of it back.

### Exams sat on paper

**Results → Paper copies** (`routes/results/paper`) shows one class against one published version: students by order number, one column per question. Keys: digits = points (quarter points), `-` = nothing written (unanswered, 0), `=` = full marks, `a`–`l` = the box ticked (`a` is the question's **first option in Fairmark**, which may differ from a shuffled printed order), several letters for multiple answers; questions with criteria get tick boxes per criterion (scaled to the question's points, like an AI grade). `packages/core/src/grading/paper.ts` checks the marks, `savePaperMarks` (`db/repos/submissions.ts`) stores each copy as a submission with `device = 'paper'`, a raw record `{"format":"fairmark-paper/1", submissionId, examVersionId, studentId, createdAt}` (its sha256 fills `file_sha256`) and graded answers (`auto_points`, so they never go to the AI). A ticked box is stored as the option id (item analysis and distractors work); points and criteria as `{ "paper": mark }`. Saving again changes only the cells that differ and keeps teacher adjustments; a student who handed in an answer file for that version is refused. Each save logs `paper.marks_saved` with every created copy and every change (old → new). When several exams share a series, **Whole series** on the results page exports their marks as one list (refused if a student appears in two papers).

## Questions

| `type` | Required fields | Optional |
|---|---|---|
| `single` | `options`: 2–12 × `{ "text", "correct" }`, exactly one correct | |
| `multi` | `options`, at least one correct | |
| `truefalse` | `answer`: `true` / `false` | |
| `matching` | `pairs`: 2–12 × `[left, right]` (or `{ "left", "right" }`) | |
| `blanks` | blanks in `text` as `{{answer}}` or `{{answer|other accepted}}` | `blanks` map/list when `{{1}}` keys are used, `wordbank`, `distractors`, `caseSensitive`, `ignoreDiacritics` |
| `short`, `essay`, `code` | | `criteria`: `{ "description", "points" }` (graded criterion by criterion by the AI), `modelAnswer`, `language` (code) |

Every question: `text` (required unless there is a picture), `points` (default 1, or the criteria total), `difficulty` (`easy` / `medium` / `hard`, also French and Arabic words), `objectives` (curriculum codes, matched without case), `image` (a file name, or a list), `svg` (an inline drawing), `image_alt`, `key` (the question's name for `exams`).

Options may also be plain strings with `answer` / `answers` naming the correct option **by its text**. A numeric answer is refused (`0` or `1`? an off-by-one would silently mark the wrong option).

Text markup: `$…$` and `\(…\)` inline formulas, `$$…$$` and `\[…\]` display formulas, `**bold**`, `*italic*`, `` `code` ``, ```` ``` ```` code blocks, `- ` and `1. ` lists, one paragraph per line, `\$` for a literal dollar. HTML is escaped, never interpreted.

## What the import checks

- **LaTeX backslashes.** JSON needs `\\frac`. An AI often writes `\frac`, which JSON reads as a form feed followed by "rac" (`\b`, `\f`, `\n`, `\r`, `\t` are JSON escapes); `\sqrt` makes the file unreadable. Before parsing, single backslashes inside strings are doubled unless they form a real escape (`\"`, `\\`, `\/`, `\uXXXX`, or `\n`, `\t`… not followed by a known LaTeX command such as `\nabla`, `\times`, `\theta`). The screen lists the repaired commands.
- **Every formula** is rendered with KaTeX; one that fails is shown on its question.
- **Each question** is converted, then validated with the same schema as the editor. Errors untick it with a reason in plain words (no correct option, unknown type, answer not among the options…); warnings keep it ticked (unknown objective code, no criteria, criteria total ≠ points, missing picture).
- **Duplicates.** A key over the type, normalised text (formulas included), pictures and answers, independent of ids, option order and formatting. A question already in any bank is not copied; a draft exam uses the existing question instead. A repeat inside the file is skipped.
- **Pictures.** Files given with the JSON (or inside a `.zip`) are matched by name, any letter case, then compressed like pictures added in the editor. SVG drawings are cleaned (DOMPurify SVG profile) and turned into PNG, so nothing in them can run. A picture that is not provided becomes `<img data-missing="fig1.png">`: the editor shows a **Choose image…** button there, and an exam containing it cannot be published (`err.examImageMissing`).

## Writing it

One transaction: curriculum nodes (new ones, and title updates when ticked), bank (if new), questions with their objectives, draft exams and their items, and one `questions.imported` log entry whose evidence is the sha256 of the file. Pictures are stored just before (content-addressed, `media.added` when new). If anything fails, nothing is written.

## Export

**Bank → Export as JSON** writes the selected bank in the same format, or every bank when none is selected (each question then carries its `bank`). Each entry carries a readable `text` and a lossless `fairmark` object (stored HTML, payload, criteria); objectives travel as codes, pictures are embedded once by sha256. Importing it elsewhere restores the questions exactly; HTML from the file is sanitised on the way in.
