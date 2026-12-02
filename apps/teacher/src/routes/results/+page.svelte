<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import {
    collectionChecklist,
    flattenObjectives,
    getExam,
    getExamVersion,
    importSubmissions,
    IMPORT_OUTCOMES,
    listClasses,
    listCurriculum,
    listExams,
    listResults,
    mergeSeriesResults,
    scoredSubmissions,
    type ChecklistRow,
    type ClassSummary,
    type ExamDetail,
    type ExamSummary,
    type ImportReport,
    type ResultRow,
  } from '@fairmark/db';
  import { analyzeItems, objectiveMastery, scoreStats, SCORE_BANDS, type ItemStats, type ObjectiveMastery, type ScoreStats } from '@fairmark/core/analytics';
  import type { ExamSnapshot } from '@fairmark/core/schema';
  import FolderInput from '@lucide/svelte/icons/folder-input';
  import FileJson from '@lucide/svelte/icons/file-json';
  import Radio from '@lucide/svelte/icons/radio';
  import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
  import Printer from '@lucide/svelte/icons/printer';
  import ClipboardPen from '@lucide/svelte/icons/clipboard-pen';
  import { app } from '#lib/app-state.svelte.ts';
  import { inbox } from '#lib/inbox.svelte.ts';
  import AiGradingPanel from '#lib/components/AiGradingPanel.svelte';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { canPickFolders, pickFolder, readFolder, readPickedFiles } from '#lib/platform/collect.ts';
  import { exportMassarSheet, exportResultsWorkbook } from '#lib/export/results-xlsx.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import SortSelect from '#lib/components/SortSelect.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  let exams = $state<ExamSummary[]>([]);
  let examId = $state<string | null>(page.url.searchParams.get('exam'));
  let exam = $state<ExamDetail | null>(null);
  let rows = $state<ResultRow[]>([]);
  let classes = $state<ClassSummary[]>([]);
  let classId = $state<string>('');
  let classPicked = false;
  let checklist = $state<ChecklistRow[]>([]);
  let report = $state<ImportReport | null>(null);
  let tab = $state<'copies' | 'analysis'>('copies');
  let busy = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);

  // analysis (one version at a time)
  let versionId = $state<string>('');
  let snapshot = $state<ExamSnapshot | null>(null);
  let stats = $state<ScoreStats | null>(null);
  let items = $state<ItemStats[]>([]);
  let mastery = $state<ObjectiveMastery[]>([]);
  let objectiveNames = $state<Record<string, string>>({});

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      exams = (await listExams(db)).filter((e) => e.versions > 0);
      classes = await listClasses(db);
      if (!examId && exams[0]) examId = exams[0].id;
      if (!classId && classes[0]) classId = classes[0].id;
      objectiveNames = Object.fromEntries(flattenObjectives(await listCurriculum(db)).map((o) => [o.id, `${o.code ? `${o.code} · ` : ''}${o.title}`]));
    })();
  });

  $effect(() => {
    const id = examId;
    void app.revision;
    if (!id) return;
    void (async () => {
      const db = await app.db;
      exam = await getExam(db, id);
      rows = await listResults(db, id);
      if (!versionId || !exam?.versions.some((v) => v.id === versionId)) versionId = exam?.versions[0]?.id ?? '';
      // Show the checklist of the class that is handing in (most results), unless the teacher picked one.
      if (!classPicked && rows.length) {
        const counts = new Map<string, number>();
        for (const r of rows) for (const s of r.students) counts.set(s.className, (counts.get(s.className) ?? 0) + 1);
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        const match = classes.find((c) => c.name === top);
        if (match) classId = match.id;
      }
    })();
  });

  $effect(() => {
    const id = examId;
    const cid = classId;
    void app.revision;
    if (!id || !cid) return;
    void (async () => (checklist = await collectionChecklist(await app.db, id, cid)))();
  });

  $effect(() => {
    const vid = versionId;
    void app.revision;
    if (!vid) return;
    void (async () => {
      const db = await app.db;
      const v = await getExamVersion(db, vid);
      snapshot = v?.snapshot ?? null;
      const subs = await scoredSubmissions(db, vid);
      stats = scoreStats(subs);
      items = v ? analyzeItems(v.snapshot, subs) : [];
      mastery = v ? objectiveMastery(v.snapshot, subs) : [];
    })();
  });

  $effect(() => {
    void inbox.load();
  });

  async function runImport(files: { name: string; text: string }[]) {
    if (!files.length) {
      toasts.show(t('results.noFiles'));
      return;
    }
    busy = true;
    try {
      report = await importSubmissions(await app.db, files);
      await app.changed();
      // show the exam that received the files
      const v = report.versions[0];
      if (v) {
        const [row] = await (await app.db).select<{ exam_id: string }>('SELECT exam_id FROM exam_versions WHERE id = ?', [v]);
        if (row) examId = row.exam_id;
      }
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  async function importFolder() {
    const dir = await pickFolder();
    if (dir) await runImport((await readFolder(dir)).files);
  }

  async function chooseInbox() {
    const dir = await pickFolder();
    if (dir) {
      await inbox.setFolder(dir);
      await inbox.start();
    }
  }

  // Parallel papers of one series (A/B…): their marks can be exported as one list.
  const series = $derived(exam?.config.series ?? null);
  const seriesExams = $derived(series ? exams.filter((e) => e.series?.toLowerCase() === series.toLowerCase()) : []);
  let mergeSeries = $state(false);

  async function exportXlsx(kind: 'results' | 'massar') {
    if (!exam) return;
    busy = true;
    try {
      let ok: boolean;
      if (mergeSeries && series && seriesExams.length > 1) {
        const db = await app.db;
        const parts = await Promise.all(seriesExams.map(async (e) => ({ examId: e.id, title: e.title, rows: await listResults(db, e.id) })));
        const merged = mergeSeriesResults(parts);
        if (merged.duplicates.length) {
          toasts.show(t('results.seriesDuplicate', { list: merged.duplicates.map((d) => `${d.name} (${d.exams.join(' / ')})`).join(', ') }), { tone: 'error', ms: 12_000 });
          return;
        }
        ok = kind === 'results' ? await exportResultsWorkbook({ title: series }, merged.rows, [], null) : await exportMassarSheet({ title: series }, merged.rows);
      } else ok = kind === 'results' ? await exportResultsWorkbook(exam, rows, items, snapshot) : await exportMassarSheet(exam, rows);
      if (ok) toasts.show(t('results.exported'), { tone: 'success' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  // sorting (every column; remembered per table)
  const rowSort = new TableSort<'order' | 'student' | 'class' | 'version' | 'mark' | 'points' | 'status' | 'duration' | 'focus'>('results.copies');
  const sortedRows = $derived(
    rowSort.apply(rows, {
      order: (r) => r.students[0]?.orderNumber,
      student: (r) => r.students.map((s) => `${s.lastName} ${s.firstName}`).join(' & '),
      class: (r) => r.students[0]?.className,
      version: (r) => r.versionN,
      mark: (r) => r.on20,
      points: (r) => r.points,
      status: (r) => r.pending * 1000 + r.overridden,
      duration: (r) => r.durationS,
      focus: (r) => r.focusLost,
    }),
  );
  const itemSort = new TableSort<'pos' | 'type' | 'difficulty' | 'discrimination' | 'answered' | 'flags'>('results.items');
  const sortedItems = $derived(
    itemSort.apply(items, {
      pos: (i) => i.pos,
      type: (i) => t(`type.${i.type as 'MCQ_SINGLE'}`),
      difficulty: (i) => (i.scored ? i.difficulty : null),
      discrimination: (i) => (i.scored ? i.discrimination : null),
      answered: (i) => (i.scored ? i.answeredRate : null),
      flags: (i) => i.flags.length,
    }),
  );
  const masterySort = new TableSort<'objective' | 'mastery'>('results.mastery');
  const sortedMastery = $derived(masterySort.apply(mastery, { objective: (m) => objectiveNames[m.objectiveId] ?? m.objectiveId, mastery: (m) => m.mean }));
  const missingSort = new TableSort<'order' | 'name'>('results.missing');

  const received = $derived(checklist.filter((c) => c.submissionId).length);
  const missing = $derived(checklist.filter((c) => !c.submissionId));
  const dur = (s: number) => `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const timeFmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { timeStyle: 'medium' }));
  const maxBin = $derived(Math.max(1, ...(stats?.bins ?? [1])));
</script>

<svelte:head><title>{t('results.title')} · Fairmark</title></svelte:head>

<div class="page">
  <header class="head">
    <h1>{t('results.title')}</h1>
    <select class="select exam-select" bind:value={examId} aria-label={t('exams.title')} onchange={() => goto(`/results?exam=${examId}`, { replace: true })}>
      {#each exams as e (e.id)}<option value={e.id}>{e.title} (v{e.versions})</option>{/each}
    </select>
  </header>

  <section class="collect">
    <div class="actions">
      {#if canPickFolders()}
        <button class="btn primary" disabled={busy} onclick={importFolder}><FolderInput size={16} /> {t('results.importFolder')}</button>
      {:else}
        <button class="btn primary" disabled={busy} onclick={() => fileInput?.click()}><FileJson size={16} /> {t('results.importFiles')}</button>
        <input bind:this={fileInput} class="visually-hidden" type="file" accept=".json" multiple onchange={async (e) => runImport(await readPickedFiles(e.currentTarget.files ?? []))} />
      {/if}
      <span class="sep"></span>
      {#if canPickFolders()}
        <div class="inbox" class:on={inbox.watching}>
          <Radio size={16} />
          {#if inbox.folder}
            <span class="folder" title={inbox.folder}>{inbox.folder}</span>
            {#if inbox.watching}
              <span class="live">{t('results.inboxOn', { n: inbox.received })}</span>
              <button class="btn ghost" onclick={() => inbox.stop()}>{t('results.inboxStop')}</button>
            {:else}
              <button class="btn" onclick={() => inbox.start()}>{t('results.inboxStart')}</button>
            {/if}
            <button class="btn ghost" onclick={chooseInbox}>{t('results.inboxChange')}</button>
          {:else}
            <button class="btn" onclick={chooseInbox}>{t('results.inboxSetup')}</button>
          {/if}
        </div>
      {/if}
      <span class="grow"></span>
      <button class="btn" disabled={!rows.length || busy} onclick={() => exportXlsx('results')}><FileSpreadsheet size={16} /> {t('results.exportExcel')}</button>
      <button class="btn" disabled={!rows.length || busy} onclick={() => exportXlsx('massar')} title={t('results.massarHint')}><FileSpreadsheet size={16} /> {t('results.exportMassar')}</button>
      {#if seriesExams.length > 1}
        <label class="check" title={t('results.massarHint')}><input type="checkbox" bind:checked={mergeSeries} /> {t('results.mergeSeries', { series: series ?? '', n: seriesExams.length })}</label>
      {/if}
      {#if examId}<a class="btn" href="/results/print?exam={examId}&v={versionId}"><Printer size={16} /> {t('results.print')}</a>{/if}
      {#if examId && versionId}<a class="btn" href="/results/paper?exam={examId}&v={versionId}&class={classId}"><ClipboardPen size={16} /> {t('results.paper')}</a>{/if}
    </div>
    {#if inbox.error}<p class="err" role="alert">{inbox.error}</p>{/if}
    <p class="hint">{t('results.inboxHint')}</p>

    {#if report}
      <div class="report" role="status">
        <strong>{t('results.reportTitle')}</strong>
        <div class="chips">
          {#each IMPORT_OUTCOMES as o (o)}
            {#if report.counts[o]}<span class="chip {o}">{t(`results.outcome.${o}`)} · {report.counts[o]}</span>{/if}
          {/each}
        </div>
        {#if report.entries.some((e) => e.outcome !== 'imported')}
          <ul>
            {#each report.entries.filter((e) => e.outcome !== 'imported') as e (e.file + e.outcome)}
              <li><code>{e.file}</code> — {t(`results.outcome.${e.outcome}`)}{e.detail ? ` (${e.detail})` : ''}</li>
            {/each}
          </ul>
        {/if}
        <button class="btn ghost" onclick={() => (report = null)}>{t('common.close')}</button>
      </div>
    {/if}
  </section>

  {#if !exams.length}
    <p class="muted">{t('results.noExams')}</p>
  {:else}
    <div class="grid">
      <section class="main">
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'copies'} class:on={tab === 'copies'} onclick={() => (tab = 'copies')}>{t('results.tab.copies')} ({rows.length})</button>
          <button role="tab" aria-selected={tab === 'analysis'} class:on={tab === 'analysis'} onclick={() => (tab = 'analysis')}>{t('results.tab.analysis')}</button>
        </div>

        {#if tab === 'copies'}
          {#if rows.length === 0}
            <p class="muted">{t('results.empty')}</p>
          {:else}
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th aria-sort={rowSort.aria('order')}><SortButton sort={rowSort} key="order">{t('students.order')}</SortButton></th>
                    <th aria-sort={rowSort.aria('student')}><SortButton sort={rowSort} key="student">{t('results.student')}</SortButton></th>
                    <th aria-sort={rowSort.aria('class')}><SortButton sort={rowSort} key="class">{t('top.class')}</SortButton></th>
                    <th aria-sort={rowSort.aria('version')}><SortButton sort={rowSort} key="version">v</SortButton></th>
                    <th class="num" aria-sort={rowSort.aria('mark')}><SortButton sort={rowSort} key="mark" align="end">{t('results.mark')}</SortButton></th>
                    <th class="num" aria-sort={rowSort.aria('points')}><SortButton sort={rowSort} key="points" align="end">{t('results.points')}</SortButton></th>
                    <th aria-sort={rowSort.aria('status')}><SortButton sort={rowSort} key="status">{t('results.status')}</SortButton></th>
                    <th class="num" aria-sort={rowSort.aria('duration')}><SortButton sort={rowSort} key="duration" align="end">{t('results.duration')}</SortButton></th>
                    <th class="num" title={t('results.focusHint')} aria-sort={rowSort.aria('focus')}><SortButton sort={rowSort} key="focus" align="end">{t('results.focus')}</SortButton></th>
                  </tr>
                </thead>
                <tbody>
                  {#each sortedRows as r (r.submissionId)}
                    <tr onclick={() => goto(`/results/${r.submissionId}`)} class="clickable">
                      <td class="tabular">{r.students.map((s) => s.orderNumber ?? '–').join(' & ')}</td>
                      <td><a href="/results/{r.submissionId}">{r.students.map((s) => `${s.lastName} ${s.firstName}`).join(' & ')}</a></td>
                      <td>{r.students[0]?.className ?? ''}</td>
                      <td class="tabular">{r.versionN}</td>
                      <td class="num tabular strong">{r.on20.toFixed(2)}</td>
                      <td class="num tabular">{r.points} / {r.max}</td>
                      <td>
                        {#if r.device === 'paper'}<span class="badge">{t('results.paperBadge')}</span>{/if}
                        {#if r.pending}<span class="badge warn">{t('results.pending', { n: r.pending })}</span>{/if}
                        {#if r.overridden}<span class="badge">{t('results.overridden', { n: r.overridden })}</span>{/if}
                      </td>
                      <td class="num tabular">{r.device === 'paper' ? '–' : dur(r.durationS)}</td>
                      <td class="num tabular" class:alert={r.focusLost >= 3}>{r.focusLost}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        {:else}
          <div class="analysis">
            {#if exam && exam.versions.length > 1}
              <label class="field version-pick">
                <span>{t('results.version')}</span>
                <select class="select" bind:value={versionId}>
                  {#each exam.versions as v (v.id)}<option value={v.id}>{t('builder.version', { n: v.n })}</option>{/each}
                </select>
              </label>
            {/if}
            {#if stats && stats.count}
              <div class="kpis">
                <div><span class="k">{t('results.count')}</span><span class="v tabular">{stats.count}</span></div>
                <div><span class="k">{t('results.mean')}</span><span class="v tabular">{stats.mean.toFixed(2)}</span></div>
                <div><span class="k">{t('results.median')}</span><span class="v tabular">{stats.median.toFixed(2)}</span></div>
                <div><span class="k">{t('results.passRate')}</span><span class="v tabular">{pct(stats.passRate)}</span></div>
                <div><span class="k">{t('results.range')}</span><span class="v tabular">{stats.min.toFixed(1)} – {stats.max.toFixed(1)}</span></div>
              </div>

              <h3>{t('results.distribution')}</h3>
              <div class="bars" role="img" aria-label={t('results.distribution')}>
                {#each stats.bins as n, i (i)}
                  <div class="bar-col">
                    <span class="bar-n tabular">{n}</span>
                    <div class="bar" class:fail={SCORE_BANDS[i + 1]! <= 10} style:height="{(n / maxBin) * 100}%"></div>
                    <span class="bar-l tabular">{SCORE_BANDS[i]}–{SCORE_BANDS[i + 1]}</span>
                  </div>
                {/each}
              </div>

              <h3>{t('results.items')}</h3>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th aria-sort={itemSort.aria('pos')}><SortButton sort={itemSort} key="pos">#</SortButton></th>
                      <th aria-sort={itemSort.aria('type')}><SortButton sort={itemSort} key="type">{t('editor.type')}</SortButton></th>
                      <th class="num" title={t('results.difficultyHint')} aria-sort={itemSort.aria('difficulty')}><SortButton sort={itemSort} key="difficulty" align="end">{t('results.difficulty')}</SortButton></th>
                      <th class="num" title={t('results.discriminationHint')} aria-sort={itemSort.aria('discrimination')}><SortButton sort={itemSort} key="discrimination" align="end">{t('results.discrimination')}</SortButton></th>
                      <th class="num" aria-sort={itemSort.aria('answered')}><SortButton sort={itemSort} key="answered" align="end">{t('results.answered')}</SortButton></th>
                      <th aria-sort={itemSort.aria('flags')}><SortButton sort={itemSort} key="flags">{t('results.flags')}</SortButton></th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each sortedItems as it (it.pos)}
                      <tr>
                        <td class="tabular">{it.pos}</td>
                        <td>{t(`type.${it.type as 'MCQ_SINGLE'}`)}</td>
                        {#if it.scored === 0}
                          <td class="num" colspan="3">–</td>
                          <td><span class="badge">{t('results.st.needs_ai')}</span></td>
                        {:else}
                          <td class="num tabular">{pct(it.difficulty)}</td>
                          <td class="num tabular">{it.discrimination === null ? '–' : it.discrimination.toFixed(2)}</td>
                          <td class="num tabular">{pct(it.answeredRate)}</td>
                          <td>{#each it.flags as f (f)}<span class="badge warn">{t(`results.flag.${f}`)}</span>{/each}</td>
                        {/if}
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>

              {#if mastery.length}
                <div class="list-head">
                  <h3>{t('results.mastery')}</h3>
                  <SortSelect sort={masterySort} options={[{ key: 'objective', label: t('sort.col.objective') }, { key: 'mastery', label: t('results.mastery') }]} />
                </div>
                <ul class="mastery">
                  {#each sortedMastery as m (m.objectiveId)}
                    <li>
                      <span class="obj">{objectiveNames[m.objectiveId] ?? m.objectiveId}</span>
                      <span class="meter"><span style:width="{m.mean * 100}%" class:low={m.mean < 0.5}></span></span>
                      <span class="tabular">{pct(m.mean)}</span>
                    </li>
                  {/each}
                </ul>
              {/if}
            {:else}
              <p class="muted">{t('results.empty')}</p>
            {/if}
          </div>
        {/if}
      </section>

      <aside class="side">
        <section class="panel">
          <h2>{t('results.checklist')}</h2>
          <select class="select" bind:value={classId} aria-label={t('top.class')} onchange={() => (classPicked = true)}>
            {#each classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
          </select>
          {#if checklist.length}
            <p class="count tabular"><strong>{received}</strong> / {checklist.length} {t('results.received')}</p>
            <div class="progress"><span style:width="{(received / checklist.length) * 100}%"></span></div>
            {#if missing.length}
              <div class="list-head">
                <h3>{t('results.missing')}</h3>
                <SortSelect sort={missingSort} options={[{ key: 'order', label: t('students.order') }, { key: 'name', label: t('results.student') }]} />
              </div>
              <ul class="missing">{#each missingSort.apply(missing, { order: (m) => m.orderNumber, name: (m) => `${m.lastName} ${m.firstName}` }) as m (m.studentId)}<li><span class="tabular">{m.orderNumber ?? '–'}</span> {m.lastName} {m.firstName}</li>{/each}</ul>
            {/if}
          {/if}
          {#if inbox.lastScan}<p class="hint">{t('results.lastScan', { time: timeFmt.format(inbox.lastScan) })}</p>{/if}
        </section>
        {#if exam && rows.length}<AiGradingPanel {exam} />{/if}
      </aside>
    </div>
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-4);
  }
  h1 {
    font-size: var(--text-xl);
  }
  .exam-select {
    min-width: 280px;
  }
  .collect {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-3) var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .sep {
    width: 1px;
    height: 24px;
    background: var(--border);
  }
  .grow {
    flex: 1;
  }
  .inbox {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-muted);
  }
  .inbox.on {
    color: var(--success);
  }
  .folder {
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
  .live {
    font-weight: 600;
  }
  a.btn {
    text-decoration: none;
  }
  .hint,
  .muted {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .err {
    color: var(--danger);
  }
  .report {
    border-top: 1px solid var(--border);
    padding-top: var(--space-2);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    align-items: flex-start;
  }
  .report ul {
    margin: 0;
    font-size: var(--text-xs);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .chip {
    font-size: var(--text-xs);
    font-weight: 600;
    border-radius: var(--radius-full);
    padding: 2px 10px;
    border: 1px solid var(--border-strong);
  }
  .chip.imported {
    border-color: var(--success);
    color: var(--success);
  }
  .chip.duplicate {
    color: var(--text-muted);
  }
  .chip.tampered,
  .chip.invalid,
  .chip.version_mismatch,
  .chip.unknown_version,
  .chip.unknown_student,
  .chip.conflict {
    border-color: var(--warning);
    color: var(--warning);
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    gap: var(--space-4);
    align-items: start;
  }
  .tabs {
    display: flex;
    gap: var(--space-1);
    border-bottom: 1px solid var(--border);
    margin-bottom: var(--space-3);
  }
  .tabs button {
    border: 0;
    background: none;
    padding: var(--space-2) var(--space-3);
    color: var(--text-muted);
    font-weight: 600;
    cursor: pointer;
    border-bottom: 3px solid transparent;
  }
  .tabs button.on {
    color: var(--primary);
    border-bottom-color: var(--accent);
  }
  .table-wrap {
    overflow-x: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    padding: 7px var(--space-3);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }
  th {
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-weight: 600;
  }
  .num {
    text-align: end;
  }
  .strong {
    font-weight: 700;
  }
  tr.clickable {
    cursor: pointer;
  }
  tr.clickable:hover {
    background: var(--bg);
  }
  td a {
    color: var(--text);
    text-decoration: none;
    font-weight: 600;
  }
  .alert {
    color: var(--warning);
    font-weight: 700;
  }
  .badge {
    font-size: var(--text-xs);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-full);
    padding: 1px 8px;
    margin-inline-end: 4px;
    white-space: nowrap;
  }
  .badge.warn {
    border-color: var(--warning);
    color: var(--warning);
  }
  .analysis {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .version-pick {
    max-width: 220px;
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: var(--space-2);
  }
  .kpis div {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
    display: flex;
    flex-direction: column;
  }
  .k {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .v {
    font: 700 var(--text-lg) / 1.2 var(--font-display);
  }
  h3 {
    font-size: var(--text-sm);
    margin-top: var(--space-2);
  }
  .bars {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: var(--space-2);
    height: 160px;
    align-items: end;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-3);
  }
  .bar-col {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    height: 100%;
    gap: 4px;
  }
  .bar {
    width: 70%;
    background: var(--primary);
    border-radius: 4px 4px 0 0;
    min-height: 2px;
  }
  .bar.fail {
    background: var(--accent);
  }
  .bar-n,
  .bar-l {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .mastery {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .mastery li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 160px 48px;
    gap: var(--space-3);
    align-items: center;
  }
  .obj {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meter {
    height: 8px;
    background: var(--border);
    border-radius: var(--radius-full);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--primary);
  }
  .meter span.low {
    background: var(--accent);
  }
  .side {
    position: sticky;
    top: 72px;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-height: calc(100vh - 88px);
    overflow: auto;
  }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  h2 {
    font-size: var(--text-md);
  }
  .count strong {
    font: 700 var(--text-xl) / 1 var(--font-display);
    color: var(--primary);
  }
  .progress {
    height: 8px;
    background: var(--border);
    border-radius: var(--radius-full);
    overflow: hidden;
  }
  .progress span {
    display: block;
    height: 100%;
    background: var(--success);
  }
  .missing {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 340px;
    overflow-y: auto;
    font-size: var(--text-sm);
  }
  .missing span {
    display: inline-block;
    width: 2em;
    color: var(--text-muted);
  }
  @media (max-width: 1100px) {
    .grid {
      grid-template-columns: 1fr;
    }
    .side {
      position: static;
    }
    .kpis {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  .list-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
</style>
