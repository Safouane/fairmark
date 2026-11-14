# 05 · Design system & UX

The goal is a calm, distraction-free tool a teacher can use at 7:55 am between classes, in French, Arabic or English, in light or dark mode, on a modest laptop.

## Foundations

| Area | Decision |
|---|---|
| Implementation | CSS custom properties (tokens) consumed by Tailwind v4; **bits-ui / shadcn-svelte** primitives restyled with the tokens; **Lucide** icons bundled locally |
| Fonts | All fonts bundled as woff2 subsets (Latin + Arabic), SIL OFL licensed. Nothing loads from the network. |
| Themes | `light`, `dark` and `system` (follows the OS). Set via `data-theme` on `<html>` and stored in settings. |
| Direction | **RTL first-class**: `dir="rtl"` for Arabic. CSS logical properties only (`margin-inline-start`, `inset-inline-end`). Directional icons (arrows, chevrons) are mirrored; others (checkmarks, media) are not. |
| Contrast | WCAG 2.2 AA (≥ 4.5:1 for text, ≥ 3:1 for UI and focus) for **both** themes, **checked in CI** by a token test |
| Motion | 150–200 ms ease-out for state changes only. Respects `prefers-reduced-motion`. No decorative animation. |

## Tokens

Semantic tokens only. Components never use raw hex values. The values below implement the chosen **Fairmark** brand (deep teal + amber, see `06-brand.md`). Contrast ratios are measured against `--surface` unless noted.

| Token | Light | Dark | Contrast (L / D) | Use |
|---|---|---|---|---|
| `--bg` | `#F6F7F4` | `#0B1215` | — | App background |
| `--surface` | `#FFFFFF` | `#121C20` | — | Cards, panels |
| `--surface-raised` | `#FFFFFF` | `#18252A` | — | Popovers, menus |
| `--border` | `#DDE3E0` | `#24343A` | — | Hairlines, inputs |
| `--text` | `#10232A` | `#E6EEEE` | 16.2 / 14.7 | Body text |
| `--text-muted` | `#56666B` | `#95A7AB` | 6.0 / 6.9 | Secondary text |
| `--primary` | `#0F4C5C` | `#7CC4D4` | 9.5 / 8.8 | Primary actions, active nav |
| `--primary-fg` | `#FFFFFF` | `#0B1215` | 9.5 / 9.6 (on primary) | Text on primary |
| `--accent` | `#E09F3E` | `#E09F3E` | fill only on light (2.1) / 8.3 on dark bg | Highlights, active-nav marker, focus halo |
| `--success` | `#1F7A4D` | `#5CC48E` | 5.3 / 8.0 | Delivered, passed, verified |
| `--warning` | `#9A6200` | `#F0B54A` | 5.1 / 9.4 | Needs review, postponed |
| `--danger` | `#B42318` | `#F28B82` | 6.6 / 7.3 | Failed verification, destructive |
| `--info` | `#1D5FA8` | `#7DB3F0` | 6.5 / 7.9 | Neutral notices |
| `--focus` | `#0F4C5C` + `--accent` halo | `#7CC4D4` + halo | — | Keyboard focus ring (2 px + 2 px offset) |

Fonts: **Plus Jakarta Sans** (headings, 600–700), **Inter** (UI text), **IBM Plex Sans Arabic** (Arabic UI). All are bundled as woff2 subsets.

The scales below are the defaults; brand alternatives swap only the colour tokens.

- **Spacing:** 4 px grid (4, 8, 12, 16, 24, 32, 48).
- **Radius:** 6 px (inputs, chips), 10 px (cards, dialogs).
- **Elevation:** flat surfaces separated by borders; one shadow level for popovers only.
- **Type scale (rem):** 0.75 · 0.875 · 1 · 1.25 · 1.5 · 2. Line-height is 1.5 for body and 1.25 for headings.
  - **Arabic:** +10 % size and 1.7 line-height.
  - Tabular numerals are used for grades and times.

## Application shell

```
┌──────────┬──────────────────────────────────────────────────────────────┐
│  ◆ Logo  │  Class: [TC-3 ▾]     ⌘K Search…         ● Grading 42/120  ☾ FR │
│──────────│──────────────────────────────────────────────────────────────│
│ ◉ Today  │                                                              │
│ ▤ Planner│                       page content                           │
│ ? Bank   │              (max width 1200 px, 24 px gutters)              │
│ ✎ Exams  │                                                              │
│ ▦ Results│                                                              │
│ ☺ Students│                                                             │
│ ✚ Support│                                                              │
│ ⎙ Dossier│                                                              │
│──────────│                                                              │
│ ⚙ Settings│                                                             │
└──────────┴──────────────────────────────────────────────────────────────┘
```

- The left rail collapses to icons below 1280 px and becomes a bottom sheet below 768 px. It is mirrored in RTL.
- The top bar holds:
  - **class switcher** (scopes every page)
  - **command palette** (Ctrl+K: jump anywhere, run actions, search questions and students)
  - **grading queue indicator** (live progress; click to open the review queue)
  - theme toggle and language switch

## Today dashboard

Six cards in a 3 × 2 responsive grid, ordered by urgency:

1. **Today's sessions:** each planned period shows its lesson. **[✓ Delivered]** is one click; [Postpone…] asks for a reason. Optional note or photo.
2. **Grading:** queue progress and ETA; "8 answers need your review" → opens the review queue.
3. **Coverage:** per class, a planned-vs-actual bar ("TC-3: 62 % planned · 55 % done").
4. **Upcoming assessments:** next 14 days, with "export ready" status.
5. **Students to support:** suggested remediation groups from the latest results.
6. **Dossier readiness:** "3 sessions not logged this week", plus today's checkpoint code with a copy button.

Empty states say what to do next ("Import your annual progression to see coverage").

## Interaction rules (distraction-free)

1. **One primary action per screen.** The single filled button; everything else is ghost or outline.
2. **Progressive disclosure.** Advanced AI settings, scoring rules and export options sit behind "More options".
3. **No modal stacks.** At most one dialog. Long forms use a side sheet.
4. **Undo over confirm.** Deletes are soft with a 10-second Undo toast; only irreversible actions confirm.
5. **Inline validation** on blur, with messages under the field. Nothing is lost on error.
6. **Lists are virtualized and keyset-paginated.** Rows show plain-text snippets; math and images render only in the preview pane.
7. **Keyboard-complete:**
   - `J`/`K` move through lists
   - `Enter` opens
   - `E` edits
   - `Ctrl+S` saves
   - in the review queue: `1–4` score a criterion, `N` goes to the next answer
8. **Editor focus mode:** hides the rail and top bar while writing a question.

## Screen inventory

| Screen | Primary action | Notes |
|---|---|---|
| Today | Mark session delivered | See above |
| Planner | Edit progression | Gantt-like weekly grid per class; drag lessons; holidays shaded |
| Question bank | New question | Search (FTS) + facets (bank, type, objective, difficulty); preview pane |
| Question editor | Save | Type-specific editors (options, pairs, structured blanks), math preview, objective tags, rubric criteria |
| Exams | New exam | Draft/published/archived tabs; version badges |
| Exam builder | Publish | Ordered items, blueprint coverage meter, points total, student preview |
| Export | Export for class… | Class picker, language, files list |
| Results | Import folder | Import report; table (order no., name, /20, status); distribution chart; item analysis tab |
| Review queue | Accept / adjust score | Criterion-by-criterion with evidence quotes; keyboard-driven |
| Students | Import roster | Massar Excel mapping (row 11; columns A/C/D defaults) |
| Support | New group | Suggested groups, sessions, before/after mastery |
| Dossier | Export dossier | Period/scope pickers, readiness checklist, anchors list |
| Settings | — | Language, theme, AI runtime and model import, backups, keys |

## Student runtime theme

A separate, minimal theme for the exam HTML:
- **High contrast in light mode only.** Classroom projectors and old screens favour light.
- 18 px base text and touch targets of at least 44 px.
- A sticky header with the timer, a save indicator ("Saved 12:04:31") and a question navigator (answered / flagged / empty).
- Large **Save to USB** step on finish, with a second "Save again" button.
- Works at 1024 × 768, in RTL, and without any font loading delays (fonts embedded).
