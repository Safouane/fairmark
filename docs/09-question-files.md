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
| `images` | Pictures embedded in the file (used by Fairmark's export), by file name or sha256. |

## Questions

| `type` | Required fields | Optional |
|---|---|---|
| `single` | `options`: 2–12 × `{ "text", "correct" }`, exactly one correct | |
| `multi` | `options`, at least one correct | |
| `truefalse` | `answer`: `true` / `false` | |
| `matching` | `pairs`: 2–12 × `[left, right]` (or `{ "left", "right" }`) | |
| `blanks` | blanks in `text` as `{{answer}}` or `{{answer|other accepted}}` | `blanks` map/list when `{{1}}` keys are used, `wordbank`, `distractors`, `caseSensitive`, `ignoreDiacritics` |
| `short`, `essay`, `code` | | `criteria`: `{ "description", "points" }` (graded criterion by criterion by the AI), `modelAnswer`, `language` (code) |

Every question: `text` (required unless there is a picture), `points` (default 1, or the criteria total), `difficulty` (`easy` / `medium` / `hard`, also French and Arabic words), `objectives` (curriculum codes, matched without case), `image` (a file name, or a list), `svg` (an inline drawing), `image_alt`.

Options may also be plain strings with `answer` / `answers` naming the correct option **by its text**. A numeric answer is refused (`0` or `1`? an off-by-one would silently mark the wrong option).

Text markup: `$…$` and `\(…\)` inline formulas, `$$…$$` and `\[…\]` display formulas, `**bold**`, `*italic*`, `` `code` ``, ```` ``` ```` code blocks, `- ` and `1. ` lists, one paragraph per line, `\$` for a literal dollar. HTML is escaped, never interpreted.

## What the import checks

- **LaTeX backslashes.** JSON needs `\\frac`. An AI often writes `\frac`, which JSON reads as a form feed followed by "rac" (`\b`, `\f`, `\n`, `\r`, `\t` are JSON escapes); `\sqrt` makes the file unreadable. Before parsing, single backslashes inside strings are doubled unless they form a real escape (`\"`, `\\`, `\/`, `\uXXXX`, or `\n`, `\t`… not followed by a known LaTeX command such as `\nabla`, `\times`, `\theta`). The screen lists the repaired commands.
- **Every formula** is rendered with KaTeX; one that fails is shown on its question.
- **Each question** is converted, then validated with the same schema as the editor. Errors untick it with a reason in plain words (no correct option, unknown type, answer not among the options…); warnings keep it ticked (unknown objective code, no criteria, criteria total ≠ points, missing picture).
- **Duplicates.** A key over the type, normalised text (formulas included), pictures and answers, independent of ids, option order and formatting. A question already in any bank is not copied; a draft exam uses the existing question instead. A repeat inside the file is skipped.
- **Pictures.** Files given with the JSON (or inside a `.zip`) are matched by name, any letter case, then compressed like pictures added in the editor. SVG drawings are cleaned (DOMPurify SVG profile) and turned into PNG, so nothing in them can run. A picture that is not provided becomes `<img data-missing="fig1.png">`: the editor shows a **Choose image…** button there, and an exam containing it cannot be published (`err.examImageMissing`).

## Writing it

One transaction: bank (if new), questions with their objectives, draft exam and items, and one `questions.imported` log entry whose evidence is the sha256 of the file. Pictures are stored just before (content-addressed, `media.added` when new). If anything fails, nothing is written.

## Export

**Bank → Export as JSON** writes the selected bank in the same format, or every bank when none is selected (each question then carries its `bank`). Each entry carries a readable `text` and a lossless `fairmark` object (stored HTML, payload, criteria); objectives travel as codes, pictures are embedded once by sha256. Importing it elsewhere restores the questions exactly; HTML from the file is sanitised on the way in.
