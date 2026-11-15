# 08 · Release and pilot

Phase 8's exit criteria are a clean offline install, a real ExamForger v1 database round-tripping with grades unchanged, and pilot feedback from 3–5 teachers. This page is the checklist for each.

## Release build

```bash
node tools/fetch-llama.mjs
pnpm install
pnpm test
pnpm typecheck
pnpm tauri build
node tools/release.mjs
```

`release/<version>/` then holds the installer, `verify.html` on its own, the three guides and `SHA256SUMS.txt`. Publish the checksums with the release so schools and inspectors can check what they received. The installer is not code-signed yet (SmartScreen warns once); signing needs a certificate and is the main open release item.

## Clean offline install (on a fresh Windows 10/11 VM or spare laptop)

- [ ] Network disconnected before copying the installer.
- [ ] Installs without administrator rights; Start-menu entry created.
- [ ] First start: database created in `%APPDATA%\app.fairmark.teacher\`; activity log shows `app.initialized`, `key.created`, `checkpoint`.
- [ ] Windows Credential Manager contains `Fairmark/teacher-signing-key`.
- [ ] Massar roster import, exam export, answer import, Excel export work.
- [ ] AI grading with a light model (1–2B) completes a run on the 4 GB reference laptop; a standard model (3–4B) on an 8 GB+ PC.
- [ ] Dossier export opens in `verify.html` (green); a changed byte turns it red.
- [ ] Uninstall keeps `%APPDATA%\app.fairmark.teacher\`; reinstall finds the data.

## ExamForger v1 migration

Automated: `packages/db/src/repos/v1import.test.ts` imports a real v1 database built with v1's own code (`tools/v1-fixture/make_v1_fixture.py`) and checks every student's total against v1.

With each pilot teacher's own v1 data:
- [ ] Copy their ExamForger folder (it is never modified), import it in **Settings → Import from ExamForger v1**.
- [ ] The report says "Every grade is identical"; any listed mismatch is explained (v1 let questions be edited after results).
- [ ] Skipped questions are recreated by hand if still needed.
- [ ] Importing the Massar list afterwards adds Massar codes to the imported students.

## Pilot (3–5 teachers, 2–4 weeks)

Tasks to observe:
1. First start to first logged session (target: under 15 minutes with the guide).
2. A week of lesson logging (target: under 2 minutes a day).
3. One assessment end to end: build, export, sit, collect (USB or LocalSend), grade, adjust, export to Massar.
4. AI grading on their own PC: which model fits, time per answer, how many answers to review.
5. One support group from a suggestion to a closed group with before/after mastery.
6. A dossier export checked with `verify.html` by someone else.

Feedback to collect for each task: time taken, where they hesitated, anything wrong or missing, and whether they would use it again. Triage into: bug (fix before release), friction (fix if cheap), request (roadmap).
