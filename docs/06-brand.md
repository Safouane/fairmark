# 06 · Brand names

13 English names in five tones. Each comes with a tagline, rationale, palette and font pairing.
- The product UI stays localized (fr / ar / en). Every font pairing includes an Arabic face for the RTL interface.
- All fonts are SIL OFL and are bundled offline.
- Palettes are listed as **primary / accent / dark / light**.

Contrast check (WCAG, see the table at the end): every primary/light and dark/light pair passes AA for text. **Accents are for fills, underlines and highlights on dark surfaces, never for text on light backgrounds.** Most accents fall below 4.5:1 there.

## A. Trustworthy & institutional (speaks to inspectors and administration)

1. **Attest**
   - Tagline: *"Teaching you can prove."*
   - Why: a plain verb that is exactly what the inspector dossier does.
   - Palette: `#14532D` / `#C9A227` / `#111827` / `#FAFAF7`
   - Fonts: Fraunces + Inter + IBM Plex Sans Arabic
2. **Classmark**
   - Tagline: *"Every class, on the record."*
   - Why: class + mark (both grade and trace); official without being bureaucratic.
   - Palette: `#1F3A5F` / `#1A9E8F` / `#0F172A` / `#F7F8FA`
   - Fonts: Source Serif 4 + Source Sans 3 + Noto Naskh Arabic
3. **Verity**
   - Tagline: *"Truth in every grade."*
   - Why: means truthfulness; signals integrity and fair assessment.
   - Palette: `#3B0764` / `#A78BFA` / `#1E1B2E` / `#FAF9FE`
   - Fonts: Libre Caslon Display + IBM Plex Sans + IBM Plex Sans Arabic

## B. Warm & teacher-first

4. **Chalkline** (was the recommendation)
   - Tagline: *"A straight line from lesson to proof."*
   - Why: a chalk line is the craftsman's tool for snapping a true straight line, and chalk is the classroom. It stands for honest, direct traceability, with a teacher's warmth rather than a compliance tone.
   - Palette: `#1E3A5F` / `#F2C14E` / `#0F172A` / `#FBFAF6`
   - Fonts: Bricolage Grotesque + Inter + Noto Sans Arabic
5. **Margin**
   - Tagline: *"Where good teaching leaves notes."*
   - Why: teachers write in margins. Quiet and personal; suits a distraction-free tool.
   - Palette: `#C2410C` / `#E7D7C1` / `#292524` / `#FFFBF5`
   - Fonts: Lora + Nunito Sans + Noto Naskh Arabic
6. **Groundwork**
   - Tagline: *"Plan it. Teach it. Show it."*
   - Why: names the whole cycle (planning, delivery, evidence); solid and dependable.
   - Palette: `#4D7C0F` / `#EAB308` / `#1C1917` / `#FAFAF5`
   - Fonts: Fraunces + Source Sans 3 + Cairo

## C. Fair & evidence-based (assessment core)

7. **Fairmark** ✅ **chosen (2026-11-14)**
   - Tagline: *"Fair grades. Clear evidence."*
   - Why: the product's two pillars in one word.
   - Palette: `#0F4C5C` / `#E09F3E` / `#0B1215` / `#F6F7F4`
   - Fonts: Plus Jakarta Sans + Inter + IBM Plex Sans Arabic
8. **Plumbline**
   - Tagline: *"Grading that stays true."*
   - Why: a plumb line is the reference for true vertical, a metaphor for unbiased, consistent marking.
   - Palette: `#334155` / `#14B8A6` / `#0F172A` / `#F8FAFC`
   - Fonts: Archivo + Archivo + Readex Pro
9. **Evidently**
   - Tagline: *"Teaching, evidently."*
   - Why: friendly and slightly witty; evidence-first without sounding legal.
   - Palette: `#6D28D9` / `#34D399` / `#1E1B2E` / `#FAF9FE`
   - Fonts: Space Grotesk + IBM Plex Sans + IBM Plex Sans Arabic

## D. Modern & minimal

10. **Throughline** ⚠
    - Tagline: *"The thread from lesson to learning."*
    - Why: a throughline is the connecting thread of a story: syllabus → lesson → assessment → intervention → dossier.
    - Palette: `#3730A3` / `#F97362` / `#18181B` / `#FAFAFA`
    - Fonts: Manrope + Manrope + Readex Pro
    - **Conflict found:** an existing *Throughline Homeschool Planner* app (lesson planning, grades, records) is on the [App Store](https://apps.apple.com/app/id6767054089) and [Google Play](https://play.google.com/store/apps/details?id=com.Throughline). It is the same category, so **not recommended**.
11. **Waypoint**
    - Tagline: *"Know where every class stands."*
    - Why: progress and position along the syllabus; calm and navigational.
    - Palette: `#0E7490` / `#FB923C` / `#0C1A1F` / `#F5FAFB`
    - Fonts: Sora + Inter + Noto Sans Arabic
12. **Tally**
    - Tagline: *"Count what counts."*
    - Why: short and memorable; grades and records added up honestly.
    - Palette: `#27272A` / `#2563EB` / `#09090B` / `#FFFFFF`
    - Fonts: Inter Display + Inter + Noto Sans Arabic
    - Note: the accent is only 3.9:1 on the dark tone, so dark mode needs a lighter blue.

## E. Craft & continuity (keeps the ExamForger name's recognition)

13. **Forgemark** (fallback)
    - Tagline: *"Forged offline. Marked with proof."*
    - Why: keeps ExamForger's "forge" equity and adds mark/record, for the lowest-friction move for current users.
    - Palette: `#1E293B` / `#EA580C` / `#020617` / `#F8FAFC`
    - Fonts: IBM Plex Sans + IBM Plex Sans + IBM Plex Sans Arabic

## Decision: Fairmark

**Fairmark** was chosen on 2026-11-14.
- **Tagline:** *Fair grades. Clear evidence.*
- **Palette:** deep teal `#0F4C5C` (primary), amber `#E09F3E` (accent: fills, highlights and the focus halo, never text on light), ink `#0B1215` (dark), mist `#F6F7F4` (light).
- **Fonts:** Plus Jakarta Sans (display), Inter (UI text), IBM Plex Sans Arabic (Arabic UI).
- The full light/dark token set derived from this palette is in `05-design-system.md`; every text pair reaches AA.

**Name risk to clear before release:**
- *Fair Marks*, an iOS **grading app for teachers** (Education category), sounds almost identical and is in the same category. This is the main confusion risk.
- *Fairmark* is also the name of a US financial-education company, and *Fairmarkit* is procurement software. Both are in unrelated classes.
- The formal checks below are therefore required, especially Nice classes 9 and 41 against "Fair Marks". **Forgemark** stays the fallback if they fail.

### Name screening (quick web search, 2026-11-14; not legal advice)

| Name | Result |
|---|---|
| Fairmark | ⚠ No product with this exact name in education software. A near-identical **[Fair Marks](https://apps.apple.com/py/app/fair-marks-marks-made-easy/id1553794401?l=en-GB)** iOS grading app for teachers exists. There is also a financial-education company called [Fairmark](https://www.cbinsights.com/company/fairmark) and procurement software called [Fairmarkit](https://www.softwareadvice.com/rfp/fairmarkit-profile/), both in other categories. |
| Throughline | ❌ An existing homeschool planner app with the same name and the same functional category |
| Chalkline | ⚠ No product with this exact name found in education software. The "chalk" prefix is crowded in edtech ([Chalk.com / Planboard](https://apps.apple.com/us/app/-/id704514651), [Chalkie](https://chalkie.ai/en/school-enquiry)), so a formal trademark search is needed for class 9/41/42 confusion. |
| Forgemark | ✅ No software product with this name found ([search results](https://www.capterra.com/p/10050540/ForgePlan/) show only unrelated "Forge*" manufacturing tools) |

Before adopting a name, run formal checks: OMPIC (Morocco), EUIPO and WIPO Global Brand Database in Nice classes 9, 41 and 42; the domain (.com / .ma); and the app stores.

## Contrast table (WCAG 2.x ratios)

| Name | primary on light | accent on dark | accent on light | dark on light |
|---|---|---|---|---|
| Attest | 8.71 | 7.33 | 2.31 ✗ | 16.96 |
| Classmark | 10.81 | 5.38 | 3.12 ✗ | 16.80 |
| Verity | 14.31 | 6.17 | 2.60 ✗ | 16.02 |
| Chalkline | 11.01 | 10.64 | 1.61 ✗ | 17.09 |
| Margin | 5.02 | 10.75 | 1.37 ✗ | 14.71 |
| Groundwork | 4.77 | 9.12 | 1.83 ✗ | 16.70 |
| **Fairmark** | **8.84** | **8.27** | 2.12 ✗ | **17.57** |
| Plumbline | 9.90 | 7.17 | 2.38 ✗ | 17.06 |
| Evidently | 6.78 | 8.73 | 1.84 ✗ | 16.02 |
| Throughline | 9.52 | 6.46 | 2.63 ✗ | 16.97 |
| Waypoint | 5.09 | 7.84 | 2.15 ✗ | 16.86 |
| Tally | 14.89 | 3.85 ✗ | 5.17 | 19.90 |
| Forgemark | 13.98 | 5.67 | 3.40 ✗ | 19.28 |

✗ = below 4.5:1, so that colour must not be used for text in that combination.
