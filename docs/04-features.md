# 04 · New features, prioritized

Effort scale for one developer: **S** ≤ 1 week · **M** 1–3 weeks · **L** > 3 weeks.
"Phase" refers to `07-roadmap.md`.

## P1: core value (ship in the first release)

| Feature | Daily workflow gain | Accountability gain | Effort | Phase |
|---|---|---|---|---|
| **Today dashboard** with one-click lesson logging, pre-filled from the progression | Opens the app to what matters today | Cahier de textes builds itself | M | 6 |
| **Curriculum tree + annual progression + coverage** | Plan once, reuse every year; share as a file | Planned vs actual: the first thing inspectors check | M | 2, 6 |
| **Objective tagging → mastery per student and class** | Grades say *what* is not understood | Assessment tied to official objectives | M | 2, 4 |
| **Item analysis** (difficulty, discrimination, distractor use, flagged items) | Finds broken or ambiguous questions automatically | Shows quality control of assessments | S | 4 |
| **Suggested remediation groups + follow-up** | One click from results to a support group | Documents support with before/after evidence | M | 6 |
| **Folder/USB bulk import with report** | Whole class in one action; no 100-file limit | Import is logged with file hashes | S | 4 |
| **Massar-compatible grade export** (and roster import kept) | Removes double data entry | Grades provably match the source | S | 4 |
| **Inspector Dossier + offline verifier** | Inspection prep goes from days to one click | Tamper-evident, anchored record | M | 7 |
| **Background AI grading with review queue** | No frozen app; review only the doubtful cases | Every AI score is explainable (criteria + evidence quote) | M | 5 |
| **Swappable AI models** (light 1B for 4 GB laptops, standard 4B for stronger PCs, RAM check, measured agreement per model) | Works on the school's 4 GB laptops and makes use of better hardware when available | Each AI grade records which model produced it; re-grading with another model is compared, never overwritten | S | 5 |

## P2: high value, after the core is stable

| Feature | Why | Effort |
|---|---|---|
| **Blueprint exam builder** (table of specifications: objectives × difficulty × count) | Balanced exams instead of v1's random sampling; defensible coverage | M |
| **Question revision history + diff** | Safe editing; published versions stay untouched | S |
| **Bank exchange packages** (export/import a bank or curriculum on USB, deduped by content hash) | Department collaboration without a network | M |
| **Rubric library** + **AI feedback drafts** (teacher approves or edits before release) | Faster, more consistent written feedback | S |
| **Printable student and parent progress sheets** (mastery per objective, /20, comments) | Communication with families where there is no connectivity | S |
| **Command palette (Ctrl+K), global search, soft delete with undo** | Speed and safety | S |
| **Exam session console**: printable seating plan, device labels, collection checklist ("23/31 files received; missing: …") | Calmer exam days, nothing lost | S |
| **Timetable-aware calendar** (weekly periods per class, holidays) | Generates the planned sessions | S |

## P3: bigger bets

| Feature | Why | Effort |
|---|---|---|
| **Optional LAN live mode** (lab with a local switch, no internet): student PCs connect to the teacher app over the local network | Live progress, instant collection, no USB shuffle. The USB flow stays the default. | L |
| **Paper answer sheets + webcam OMR** (QR-identified sheets scanned by the laptop camera) | Assessment for classes without computers | L |
| **Local-LLM question drafting** from lesson text or objectives, with mandatory teacher review | Faster bank growth | M |
| **Department / head-of-school mode**: merge dossiers and banks from several teachers | School-level reporting | L |
| **Accessibility options in the student runtime**: font size, dyslexia-friendly font, extra time per student | Inclusion; also logged as an accommodation | S–M |

## Explicitly out of scope

- Cloud sync or accounts: they conflict with the air-gapped premise.
- Proctoring via webcam or screen recording: privacy-invasive, and weak evidence.
- LLM grading without teacher review of flagged items.
