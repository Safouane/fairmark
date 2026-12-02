<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { SvelteMap } from 'svelte/reactivity';
  import { getExam, getPaperGrid, listClasses, listExams, savePaperMarks, type ClassSummary, type ExamDetail, type ExamSummary, type PaperGridRow } from '@fairmark/db';
  import { paperAnswer, sameMark, type PaperIssue, type PaperMark } from '@fairmark/core/grading';
  import type { MessageKey } from '@fairmark/core/i18n';
  import type { ExamSnapshot, SnapshotItem } from '@fairmark/core/schema';
  import { htmlToText, snippet } from '@fairmark/core/text';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Save from '@lucide/svelte/icons/save';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { richHtml } from '#lib/rich-html.ts';

  let exams = $state<ExamSummary[]>([]);
  let examId = $state(page.url.searchParams.get('exam') ?? '');
  let exam = $state<ExamDetail | null>(null);
  let versionId = $state(page.url.searchParams.get('v') ?? '');
  let classes = $state<ClassSummary[]>([]);
  let classId = $state(page.url.searchParams.get('class') ?? '');
  let snapshot = $state.raw<ExamSnapshot | null>(null);
  let rows = $state.raw<PaperGridRow[]>([]);
  let busy = $state(false);
  let problems = $state<string[]>([]);

  /** What the teacher typed in a cell, or the criteria ticked for a question with a rubric. */
  type Cell = { text: string; criteria: Record<string, number> | null };
  const cells = new SvelteMap<string, Cell>();
  const key = (studentId: string, pos: number) => `${studentId}:${pos}`;
  let focus = $state<{ r: number; c: number } | null>(null);

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      exams = (await listExams(db)).filter((e) => e.versions > 0);
      classes = await listClasses(db);
      if (!examId && exams[0]) examId = exams[0].id;
      if (!classId && classes[0]) classId = classes[0].id;
    })();
  });

  $effect(() => {
    const id = examId;
    void app.revision;
    if (!id) return;
    void (async () => {
      exam = await getExam(await app.db, id);
      if (!exam?.versions.some((v) => v.id === versionId)) versionId = exam?.versions[0]?.id ?? '';
    })();
  });

  $effect(() => {
    const vid = versionId;
    const cid = classId;
    void app.revision;
    if (!vid || !cid) return;
    void (async () => {
      const grid = await getPaperGrid(await app.db, vid, cid);
      snapshot = grid?.snapshot ?? null;
      rows = grid?.rows ?? [];
      cells.clear();
      for (const row of rows)
        for (const item of grid?.snapshot.items ?? []) {
          const m = row.marks[String(item.pos)];
          if (m) cells.set(key(row.studentId, item.pos), cellOf(m));
        }
      // After a save: rows that were not saved (incomplete, refused) keep what was typed, and their messages.
      const kept = afterSave;
      afterSave = null;
      if (kept && kept.versionId === vid) for (const [k, c] of kept.cells) cells.set(k, c);
      problems = kept && kept.versionId === vid ? kept.problems : [];
    })();
  });
  let afterSave: { versionId: string; cells: [string, Cell][]; problems: string[] } | null = null;

  const fmt = (n: number) => String(Math.round(n * 100) / 100);
  const cellOf = (m: PaperMark): Cell =>
    'blank' in m ? { text: '-', criteria: null } : 'points' in m ? { text: fmt(m.points), criteria: null } : 'choice' in m ? { text: m.choice, criteria: null } : { text: '', criteria: { ...m.criteria } };
  const isChoice = (item: SnapshotItem) => 'options' in item.payload;

  /** The mark a cell stands for: null when empty, 'bad' when unreadable. */
  function markOf(item: SnapshotItem, cell: Cell | undefined): PaperMark | null | 'bad' {
    if (!cell) return null;
    if (cell.criteria) return { criteria: cell.criteria };
    const s = cell.text.trim();
    if (!s) return null;
    if (s === '-') return { blank: true };
    if (s === '=') return { points: item.points };
    if (/^[a-l]+$/i.test(s)) return { choice: s.toLowerCase() };
    const n = s.replace(',', '.');
    return /^\d+(\.\d+)?$/.test(n) ? { points: Number(n) } : 'bad';
  }

  /** Each row checked as the teacher types: total, problems per cell, changed since the last save. */
  const states = $derived(
    rows.map((row) => {
      const issues = new Map<number, PaperIssue>();
      const marks: Record<string, PaperMark> = {};
      let total = 0;
      let filled = 0;
      let dirty = false;
      for (const item of snapshot?.items ?? []) {
        const m = markOf(item, cells.get(key(row.studentId, item.pos)));
        const saved = row.marks[String(item.pos)] ?? null;
        if (m === null) {
          if (saved) dirty = true;
          continue;
        }
        filled++;
        const r = paperAnswer(item, m === 'bad' ? { text: '?' } : m);
        if (r.answer) {
          total += r.answer.points;
          marks[String(item.pos)] = r.answer.mark;
          if (!saved || !sameMark(saved, r.answer.mark)) dirty = true;
        } else {
          issues.set(item.pos, r.issues[0]!);
          dirty = true;
        }
      }
      const n = snapshot?.items.length ?? 0;
      const missing = filled > 0 && filled < n ? (snapshot?.items ?? []).filter((i) => !marks[String(i.pos)] && !issues.has(i.pos)).map((i) => i.pos) : [];
      return { issues, marks, total: Math.round(total * 100) / 100, filled, missing, dirty: row.source !== 'file' && dirty, complete: filled === n && issues.size === 0 };
    }),
  );
  const maxPoints = $derived(Math.round((snapshot?.items.reduce((s, i) => s + i.points, 0) ?? 0) * 100) / 100);
  const nDirty = $derived(states.filter((s) => s.dirty).length);

  const issueText = (i: PaperIssue) => t(`paper.issue.${i.code}` as MessageKey, { pos: i.pos, ...i.params });
  const nameOf = (row: PaperGridRow) => `${row.lastName} ${row.firstName}`;

  // ── Keyboard entry ──────────────────────────────────────────────────────────────────────
  const editable = (r: number) => rows[r] !== undefined && rows[r]!.source !== 'file';
  /** Focuses a cell, skipping rows that came from an answer file (in the direction of travel). */
  function go(r: number, c: number, dir: 1 | -1 = 1) {
    const n = snapshot?.items.length ?? 0;
    while (r >= 0 && r < rows.length && !editable(r)) r += dir;
    if (r < 0 || r >= rows.length || c < 0 || c >= n) return;
    const el = document.getElementById(`cell-${r}-${c}`) as HTMLInputElement | null;
    el?.focus();
    el?.select();
  }
  function next(r: number, c: number) {
    const n = snapshot?.items.length ?? 0;
    if (c + 1 < n) go(r, c + 1);
    else go(r + 1, 0);
  }
  function setCell(r: number, c: number, cell: Cell) {
    const row = rows[r];
    const item = snapshot?.items[c];
    if (row && item) cells.set(key(row.studentId, item.pos), cell);
  }

  function onKey(e: KeyboardEvent, r: number, c: number) {
    const item = snapshot!.items[c]!;
    const cell = cells.get(key(rows[r]!.studentId, item.pos));
    const k = e.key;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const rtl = prefs.lang === 'ar';
    if (k === 'Enter' || (k === 'Tab' && !e.shiftKey)) {
      e.preventDefault();
      next(r, c);
    } else if (k === 'Tab' && e.shiftKey) {
      e.preventDefault();
      go(c > 0 ? r : r - 1, c > 0 ? c - 1 : (snapshot?.items.length ?? 1) - 1, -1);
    } else if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault();
      go(r + (k === 'ArrowDown' ? 1 : -1), c, k === 'ArrowDown' ? 1 : -1);
    } else if (k === 'ArrowRight' || k === 'ArrowLeft') {
      e.preventDefault();
      go(r, c + ((k === 'ArrowRight') !== rtl ? 1 : -1));
    } else if (k === '-') {
      e.preventDefault();
      setCell(r, c, { text: '-', criteria: null });
      next(r, c);
    } else if (k === '=') {
      e.preventDefault();
      setCell(r, c, { text: fmt(item.points), criteria: null });
      next(r, c);
    } else if (/^[a-l]$/i.test(k)) {
      e.preventDefault();
      if (!isChoice(item)) return;
      const letter = k.toLowerCase();
      if (item.payload.type === 'MCQ_MULTI') {
        // several boxes: each letter toggles
        const now = /^[a-l]+$/.test(cell?.text ?? '') ? cell!.text : '';
        const set = now.includes(letter) ? now.replace(letter, '') : [...now + letter].sort().join('');
        setCell(r, c, { text: set, criteria: null });
      } else {
        setCell(r, c, { text: letter, criteria: null });
        next(r, c);
      }
    } else if (/^[0-9.,]$/.test(k) && cell?.criteria) {
      // typing points over ticked criteria replaces them
      e.preventDefault();
      setCell(r, c, { text: k, criteria: null });
    } else if (k.length === 1 && !/^[0-9.,]$/.test(k)) {
      e.preventDefault(); // nothing else means anything in a mark
    }
  }

  // ── Criteria of the focused cell ────────────────────────────────────────────────────────
  const focused = $derived(focus && snapshot ? { row: rows[focus.r], item: snapshot.items[focus.c], r: focus.r, c: focus.c } : null);
  function tick(criterion: string, on: boolean) {
    if (!focused?.row || !focused.item?.rubric) return;
    const cur = cells.get(key(focused.row.studentId, focused.item.pos))?.criteria ?? Object.fromEntries(focused.item.rubric.map((x) => [x.id, 0]));
    const pts = focused.item.rubric.find((x) => x.id === criterion)?.points ?? 0;
    setCell(focused.r, focused.c, { text: '', criteria: { ...cur, [criterion]: on ? pts : 0 } });
  }
  const shown = (item: SnapshotItem, cell: Cell | undefined) => {
    if (!cell) return '';
    if (!cell.criteria) return cell.text;
    const r = paperAnswer(item, { criteria: cell.criteria });
    return r.answer ? `${fmt(r.answer.points)} ✓` : '?';
  };

  async function save() {
    if (!snapshot || busy) return;
    const ready = rows.map((row, i) => ({ row, s: states[i]! })).filter(({ s }) => s.dirty);
    const invalid = ready.filter(({ s }) => !s.complete);
    problems = invalid.map(({ row, s }) => `${nameOf(row)} : ${[...[...s.issues.values()].map(issueText), ...(s.filled ? s.missing : (snapshot?.items ?? []).map((i) => i.pos)).map((pos) => t('paper.issue.missing', { pos }))].join(' · ')}`);
    const send = ready.filter(({ s }) => s.complete).map(({ row, s }) => ({ studentId: row.studentId, marks: s.marks }));
    if (!send.length) {
      if (!invalid.length) toasts.show(t('paper.nothing'));
      return;
    }
    busy = true;
    try {
      const report = await savePaperMarks(await app.db, versionId, send);
      const byId = new Map(rows.map((r) => [r.studentId, r]));
      problems = [
        ...problems,
        ...report.rejected.map((x) => t(`paper.rejected.${x.reason}`, { name: byId.get(x.studentId) ? nameOf(byId.get(x.studentId)!) : x.studentId, detail: (x.issues ?? []).map(issueText).join(' · ') })),
      ];
      toasts.show(t('paper.saved', { created: report.created, updated: report.updated }), { tone: 'success' });
      const unsaved = new Set([...invalid.map(({ row }) => row.studentId), ...report.rejected.map((x) => x.studentId)]);
      afterSave = { versionId, cells: [...cells.entries()].filter(([k]) => unsaved.has(k.slice(0, k.lastIndexOf(':')))), problems };
      await app.changed();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error', ms: 8000 });
    } finally {
      busy = false;
    }
  }

  const letters = 'abcdefghijkl';
</script>

<svelte:head><title>{t('paper.title')} · Fairmark</title></svelte:head>

<div class="page">
  <header class="head">
    <a class="btn ghost" href="/results?exam={examId}"><ArrowLeft size={16} class="flip-rtl" /> {t('results.title')}</a>
    <h1>{t('paper.title')}</h1>
    <select class="select" bind:value={examId} aria-label={t('exams.title')} onchange={() => goto(`/results/paper?exam=${examId}`, { replace: true })}>
      {#each exams as e (e.id)}<option value={e.id}>{e.title}</option>{/each}
    </select>
    {#if exam && exam.versions.length > 1}
      <select class="select" bind:value={versionId} aria-label={t('paper.version')}>
        {#each exam.versions as v (v.id)}<option value={v.id}>{t('builder.version', { n: v.n })}</option>{/each}
      </select>
    {/if}
    <select class="select" bind:value={classId} aria-label={t('top.class')}>
      {#each classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
    </select>
    <span class="grow"></span>
    {#if nDirty}<span class="muted" aria-live="polite">{t('paper.unsaved', { n: nDirty })}</span>{/if}
    <button class="btn primary" disabled={busy || !nDirty} onclick={save}><Save size={16} /> {busy ? t('paper.saving') : t('paper.save')}</button>
  </header>

  <p class="hint">{t('paper.hint')}</p>

  {#if problems.length}
    <ul class="problems" role="alert">
      {#each problems as p, i (i)}<li class="bidi">{p}</li>{/each}
    </ul>
  {/if}

  {#if !exams.length}
    <p class="muted">{t('paper.noVersion')}</p>
  {:else if snapshot}
    <div class="table-wrap">
      <table class="grid">
        <thead>
          <tr>
            <th class="who">{t('results.student')}</th>
            {#each snapshot.items as item, c (item.pos)}
              <th class="q" title={snippet(htmlToText(item.stemHtml), 140)}>
                <span>Q{c + 1}</span>
                <span class="max tabular">/{fmt(item.points)}</span>
                {#if isChoice(item)}<span class="max">a–{letters['options' in item.payload ? item.payload.options.length - 1 : 0]}</span>{/if}
                {#if item.rubric?.length}<span class="max">✓</span>{/if}
              </th>
            {/each}
            <th class="num">{t('paper.total')}</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as row, r (row.studentId)}
            {@const s = states[r]}
            <tr class:dirty={s?.dirty} class:locked={row.source === 'file'}>
              <th class="who" scope="row">
                <span class="tabular order">{row.orderNumber ?? '–'}</span>
                <span class="bidi">{nameOf(row)}</span>
                {#if row.source === 'file'}<span class="badge">{t('paper.fileCopy')}</span>{/if}
              </th>
              {#each snapshot.items as item, c (item.pos)}
                {@const cell = cells.get(key(row.studentId, item.pos))}
                {@const issue = s?.issues.get(item.pos)}
                <td class:bad={!!issue} class:over={row.overridden.includes(item.pos)} title={issue ? issueText(issue) : row.overridden.includes(item.pos) ? t('paper.overridden') : ''}>
                  <input
                    id="cell-{r}-{c}"
                    class="cell tabular"
                    inputmode="decimal"
                    autocomplete="off"
                    aria-label="{nameOf(row)}, Q{c + 1}"
                    disabled={row.source === 'file'}
                    value={shown(item, cell)}
                    onfocus={(e) => {
                      focus = { r, c };
                      e.currentTarget.select();
                    }}
                    onkeydown={(e) => onKey(e, r, c)}
                    oninput={(e) => setCell(r, c, { text: e.currentTarget.value, criteria: null })}
                  />
                </td>
              {/each}
              <td class="num tabular">{s && s.filled ? `${fmt(s.total)} / ${fmt(maxPoints)}` : ''}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    {#if focused?.row && focused.item}
      {@const item = focused.item}
      <section class="detail" aria-live="polite">
        <h2><span class="bidi">{nameOf(focused.row)}</span> · Q{focused.c + 1} · /{fmt(item.points)}</h2>
        <div class="stem rich-content" use:richHtml={{ html: item.stemHtml }}></div>
        {#if 'options' in item.payload}
          <ol class="letters">
            {#each item.payload.options as o, i (o.id)}<li class:correct={o.correct}><strong>{letters[i]}</strong> <span class="rich-content" use:richHtml={{ html: o.html }}></span></li>{/each}
          </ol>
        {/if}
        {#if item.rubric?.length && focused.row.source !== 'file'}
          {@const crit = cells.get(key(focused.row.studentId, item.pos))?.criteria ?? {}}
          <fieldset class="criteria">
            <legend>{t('editor.rubric')}</legend>
            {#each item.rubric as c (c.id)}
              <label class="check"><input type="checkbox" checked={(crit[c.id] ?? 0) > 0} onchange={(e) => tick(c.id, e.currentTarget.checked)} /> <span dir="auto">{c.description}</span> <span class="muted tabular">({fmt(c.points)})</span></label>
            {/each}
          </fieldset>
        {/if}
      </section>
    {/if}
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  h1 {
    font-size: var(--text-xl);
  }
  a.btn {
    text-decoration: none;
  }
  .grow {
    flex: 1;
  }
  .hint,
  .muted {
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .problems {
    margin: 0;
    padding: var(--space-2) var(--space-4);
    border-inline-start: 3px solid var(--danger);
    background: var(--surface);
    color: var(--danger);
    font-size: var(--text-sm);
  }
  .table-wrap {
    overflow: auto;
    max-height: 62vh;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }
  .grid {
    border-collapse: collapse;
    font-size: var(--text-sm);
  }
  .grid th,
  .grid td {
    border-bottom: 1px solid var(--border);
    padding: 2px var(--space-1);
    text-align: center;
  }
  .grid thead th {
    position: sticky;
    top: 0;
    background: var(--surface-raised, var(--surface));
    z-index: 1;
  }
  .grid .who {
    position: sticky;
    inset-inline-start: 0;
    background: var(--surface);
    text-align: start;
    white-space: nowrap;
    padding-inline: var(--space-2);
    font-weight: 400;
  }
  .grid thead .who {
    z-index: 2;
  }
  .order {
    display: inline-block;
    min-width: 2em;
    color: var(--text-muted);
  }
  .q {
    min-width: 3.5em;
  }
  .q span {
    display: block;
  }
  .max {
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: 400;
  }
  .num {
    text-align: end;
    white-space: nowrap;
    padding-inline: var(--space-2);
  }
  .cell {
    width: 3.5em;
    padding: 2px 4px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: center;
  }
  .cell:focus {
    outline: 2px solid var(--primary);
    background: var(--bg);
  }
  td.bad .cell {
    border-color: var(--danger);
    color: var(--danger);
  }
  td.over .cell {
    text-decoration: underline dotted;
  }
  tr.dirty .who {
    box-shadow: inset 3px 0 0 var(--warning);
  }
  tr.locked {
    color: var(--text-muted);
  }
  .badge {
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0 var(--space-2);
    font-size: var(--text-xs);
    margin-inline-start: var(--space-2);
  }
  .detail {
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    font-size: var(--text-sm);
  }
  .detail h2 {
    font-size: var(--text-base, 1rem);
  }
  .letters {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-4);
  }
  .letters li.correct strong {
    color: var(--success);
  }
  .criteria {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
</style>
