# Fairmark — teacher's guide

*Fair grades. Clear evidence.*

Fairmark runs entirely on your computer, with no internet and no account. This guide follows a school year: install, prepare, teach every day, assess, grade, support students and present your work to an inspector.

## 1. Install

1. Run `Fairmark_<version>_x64-setup.exe` (from a USB stick, for example). No administrator rights are needed.
2. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the program is not code-signed yet).
3. Your data lives in `%APPDATA%\app.fairmark.teacher\`: the database, one automatic backup per day (`backups` folder) and AI models. Uninstalling or updating Fairmark does not remove it.

**Moving to another PC:** install Fairmark on the new PC, then copy the `%APPDATA%\app.fairmark.teacher\` folder from the old one. Fairmark then creates a new signing key and records it in the log: this is expected.

## 2. First start (about 15 minutes)

1. **Settings**: choose the language (français, العربية, English) and the theme.
2. **Were you using ExamForger?** In **Settings → Import from ExamForger v1**, choose the folder containing `ExamForger.exe` and `db.sqlite3`. Banks, questions, images, classes, exams and results come over in one go, with every grade unchanged. Read the report: it lists questions that could not be brought over (for example an MCQ with no correct option ticked).
3. **Students → Import from Massar**: choose the Massar Excel export (one sheet per class). Students are recognized by their Massar code; importing again later updates the list without duplicates.
4. **Planner → Curriculum**: create the subject, its units, lessons and objectives (or complete the imported ones). Objectives are used to measure student mastery.
5. **Planner → Timetable**: enter the first and last day of the year, the holidays, then your time slots (class, day, hours).
6. **Planner → Progression**: for each class, choose the subject, then the planned week of each lesson. **Fill** spreads lessons automatically; **Copy from…** reuses another class's progression; **Import (Excel)** reads a "lesson / week" table.

## 3. Every day: the Today screen

- Today's sessions appear with the lesson planned by the progression.
  - **Taught**: the session took place, the lesson continues next time.
  - **Taught · lesson finished**: the lesson is complete.
  - **…**: choose another lesson, add a note (activities, homework), or mark the session **postponed** or **cancelled** with a reason.
- A banner lists recent sessions not filled in: one click on **Fill in**.
- A mistake? Open the session and click **Correct**: it goes back to "planned" and the correction stays in the log.
- The **Syllabus coverage** card compares, for each class, the lessons finished with what was planned by this date (the line).
- **Today's code** (Activity log card): copy it now and then into your paper lesson log. It anchors your log outside the computer.

## 4. Questions and exams

- **Question bank**: MCQ (one or several answers), true/false, matching, fill in the blanks (typed or word bank), short answer, essay, code. Math formulas and images are supported. Link each question to one or more objectives.
- **Exams → New exam**: add questions, set the duration, mode, language, shuffling, pair work and, for open questions, AI grading.
- **Publish version** freezes the exam: files you hand out stay valid even if you edit questions later.
- **Series (parallel papers)**: give papers A, B… of the same test the same series name. Their marks can then be exported together, one mark per student.
- **Export for** a class produces a single `.html` file to copy to students' computers. **Print** gives a paper version.

### Importing questions from a file (or an AI)

**Inside a bank → Import into this bank…** adds the list of questions to that bank, after the ones already there. **Bank → Import…** adds as many questions as you like at once, from a JSON file in the `fairmark-questions/1` format.

1. **Copy the AI instructions**, paste them into ChatGPT, Claude or Gemini, then write your request after them ("20 questions on derivatives, final year, with a 55-minute exam"). Tick "Add my objectives" so the AI uses your codes.
2. Paste the AI's answer into the box, or choose the `.json` file with its images (or a `.zip` holding everything).
3. The preview shows each question as it will appear, formulas included. Questions with an error are unticked, with the reason; so are those already in your banks. Choose the bank, and optionally a draft exam, then **Import**.

Formulas where the AI forgot to double the backslashes (`\frac` instead of `\\frac`) are repaired and reported. A missing image stays as a "Missing image" frame: add it in the preview or later in the editor (**Choose image…**); the exam cannot be published before. Questions written by an AI are drafts: read them over before publishing.

**Curriculum and several exams in one file.** A file can also bring part of the curriculum (subject, unit, lesson, objective, by code) and several exams, for example papers A and B of one series. The preview then shows **Curriculum in the file** (new items, items already there, titles to update) and **Draft exams to create**. If a code in the file contradicts your curriculum (another type, another place), the import is blocked with the reason. Importing the same file again creates nothing new.

**Export as JSON** writes the same format, images included: the open bank, or **all banks** when none is selected. **Import a bank…** then recreates each bank under its name (a bank with the same name is added to).

## 5. Exam day

1. Copy the `.html` file to each computer (USB stick) and open it in the browser. No connection is needed.
2. Students pick their name (and partner, if allowed), answer, then save their answers: the file is saved on the computer. If the power goes out, answers are kept in the browser.
3. Collect the answer files by USB stick, or with **LocalSend**: turn the network on only after the exam.

## 6. Collect and grade

- **Results → Import a folder (USB stick)…**: Fairmark checks every file (edited after the exam, duplicate, wrong exam, unknown student) and explains every refusal in the import report.
- **Receive via LocalSend**: choose LocalSend's download folder; answer files are imported as they arrive.
- Closed questions are graded at once. The collection checklist shows who has not handed in yet.
- **Adjusting** a grade always asks for a reason; it appears in the inspector dossier.
- **Exports**: Excel (results and analysis) and **Marks for Massar** (one sheet per class, in list order).
- **Analysis**: difficulty and discrimination of each question, grade distribution, mastery of each objective.
- **Series**: when the exam belongs to a series, tick **Whole series "…"** before exporting: one list, one mark per student, whichever paper they sat.

### Paper copies

For an exam taken on paper, choose the exam and the class in **Results**, then **Paper copies** (the exam must be published). A grid shows one row per student and one column per question; type what is written on each copy:

- a number: the points earned (`1.5` or `1,5`, in quarter points);
- `-`: nothing written; `=`: full marks;
- `a`, `b`, `c`…: the box the student ticked (`a` = the question's first option in Fairmark); Fairmark then grades it itself;
- on a question with criteria, **Enter** opens the criteria to tick.

**Enter** or the arrow keys move to the next cell. Problems (mark too high, unknown box…) show on the row. **Save** creates or updates the copies, labelled **Paper** in the results. These marks count in question analysis and objective mastery, never go through AI grading, and every entry is written to the activity log. A mark already adjusted by hand keeps its adjustment.

### AI grading of open answers

1. **Settings → AI grading**: add a model (a `.gguf` file from a USB stick, or a model already in Ollama). Fairmark shows whether it fits the computer's memory.
   - Recommended, even on a 4 GB laptop: **Gemma 4 E2B** (file `gemma-4-E2B-it-Q4_K_M.gguf`, ≈ 27 s per answer on a 4 GB i5). Close other programs while it grades.
   - Avoid 1B models: fast, but they grade poorly.
   - Click **Check quality**: the model grades 8 reference answers and Fairmark tells you whether it "grades like the teacher", is "fair, check its grades" or "unreliable", with its speed on your PC.
   - You can switch models at any time.
2. **Results → AI grading → Grade with AI**: grading runs in the background (pause and resume). Allow 20 to 60 seconds per answer depending on the PC.
3. The **To review** list gathers doubtful cases (model unsure, 0 points on a written answer, unusable reply). Open the sheet, read the criteria and the quoted words, adjust if needed.
4. **Compare with another model** has a second model grade the same answers without changing any grade; you adopt its grades or not. Your own adjustments always win.

## 7. Support

- After an assessment, Fairmark suggests groups: "6 students below 50% on AN.2.2". **Create the group** prepares it in one click.
- On the group page: record each support session, choose the **follow-up assessment**, then **Close** with an outcome. Mastery before / after is computed automatically.

## 8. Inspector dossier

1. **Dossier**: check the readiness (log intact, sessions filled in).
2. Enter the teacher, school, subject, period and classes. Option: replace student names with S-001, S-002… in the report.
3. **Preview and print (PDF)**: choose "Microsoft Print to PDF" to get the PDF.
4. **Export (.zip)** produces the full dossier: report, signed log, students' answer files and `verify.html`. The inspector opens `verify.html` (no internet needed), drops the `.zip` onto it and gets a green or red result.
5. If the inspector writes the **code of the last entry** on the visit report, record that code in **Dossier → Checkpoints and anchors**.

## 9. Backups

- A backup is made automatically each day at first start (the last 14 are kept) in `%APPDATA%\app.fairmark.teacher\backups\`.
- **Settings → Back up now** makes one immediately. Copy this folder to a USB stick regularly.

## 10. Troubleshooting

| Problem | What to do |
|---|---|
| "File edited after the exam" on import | The answer file was changed after the student saved it: it is not imported. |
| "Student already submitted" | Fairmark keeps the first file. To replace it: delete it (the reason is logged), then import the new one. |
| "Not enough memory for this model" | Close other programs or choose a lighter model. |
| AI grading is slow | Normal on a small PC: let it run (it can be paused) or use a lighter model. |
| "The log does not verify" | Do not export a dossier; restore the latest backup and get help. |
