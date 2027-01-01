<script lang="ts">
  import { page } from '$app/state';
  import { getExam, getExamVersion, listResults, scoredSubmissions, type ExamDetail, type ResultRow } from '@fairmark/db';
  import { analyzeItems, scoreStats, SCORE_BANDS, type ItemStats, type ScoreStats } from '@fairmark/core/analytics';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Printer from '@lucide/svelte/icons/printer';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';

  const examId = $derived(page.url.searchParams.get('exam') ?? '');
  const versionId = $derived(page.url.searchParams.get('v') ?? '');
  let exam = $state<ExamDetail | null>(null);
  let rows = $state<ResultRow[]>([]);
  let stats = $state<ScoreStats | null>(null);
  let items = $state<ItemStats[]>([]);

  $effect(() => {
    const e = examId;
    const v = versionId;
    void (async () => {
      const db = await app.db;
      exam = await getExam(db, e);
      rows = (await listResults(db, e)).filter((r) => !v || r.examVersionId === v);
      const ver = v ? await getExamVersion(db, v) : null;
      const versionIds = v ? [v] : [...new Set(rows.map((r) => r.examVersionId))];
      const subs = (await Promise.all(versionIds.map((id) => scoredSubmissions(db, id)))).flat();
      stats = scoreStats(subs);
      items = ver ? analyzeItems(ver.snapshot, subs) : [];
    })();
  });

  const sorted = $derived(
    [...rows].sort((a, b) => (a.students[0]?.className ?? '').localeCompare(b.students[0]?.className ?? '') || (a.students[0]?.orderNumber ?? 999) - (b.students[0]?.orderNumber ?? 999)),
  );
  const maxBin = $derived(Math.max(1, ...(stats?.bins ?? [1])));
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const today = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { dateStyle: 'long' }).format(new Date()));
</script>

<svelte:head><title>{exam?.title ?? ''} · {t('results.print')}</title></svelte:head>

<div class="toolbar no-print">
  <a class="btn ghost" href="/results?exam={examId}"><ArrowLeft size={16} /> {t('print.back')}</a>
  <button class="btn primary" onclick={() => window.print()}><Printer size={16} /> {t('print.print')}</button>
</div>

{#if exam && stats}
  <article class="sheet">
    <header>
      <h1>{exam.title}</h1>
      <p class="meta">{t('results.reportOf', { date: today })} · {t('results.count')} : {stats.count}</p>
    </header>

    <section class="kpis">
      <div><span>{t('results.mean')}</span><strong>{stats.mean.toFixed(2)}</strong></div>
      <div><span>{t('results.median')}</span><strong>{stats.median.toFixed(2)}</strong></div>
      <div><span>{t('results.passRate')}</span><strong>{pct(stats.passRate)}</strong></div>
      <div><span>{t('results.range')}</span><strong>{stats.min.toFixed(1)} – {stats.max.toFixed(1)}</strong></div>
      <div><span>σ</span><strong>{stats.sd.toFixed(2)}</strong></div>
    </section>

    <h2>{t('results.distribution')}</h2>
    <div class="bars">
      {#each stats.bins as n, i (i)}
        <div class="col"><span>{n}</span><div class="bar" style:height="{(n / maxBin) * 100}%"></div><small>{SCORE_BANDS[i]}–{SCORE_BANDS[i + 1]}</small></div>
      {/each}
    </div>

    <h2>{t('results.tab.copies')}</h2>
    <table>
      <thead><tr><th>{t('top.class')}</th><th>{t('students.order')}</th><th>{t('results.student')}</th><th class="num">{t('results.mark')}</th><th class="num">{t('results.points')}</th><th></th></tr></thead>
      <tbody>
        {#each sorted as r (r.submissionId)}
          <tr>
            <td>{r.students[0]?.className}</td>
            <td>{r.students.map((s) => s.orderNumber ?? '–').join(' & ')}</td>
            <td>{r.students.map((s) => `${s.lastName} ${s.firstName}`).join(' & ')}</td>
            <td class="num"><strong>{r.on20.toFixed(2)}</strong></td>
            <td class="num">{r.points} / {r.max}</td>
            <td>{r.pending ? t('results.pending', { n: r.pending }) : ''}</td>
          </tr>
        {/each}
      </tbody>
    </table>

    {#if items.length}
      <h2>{t('results.items')}</h2>
      <table>
        <thead><tr><th>#</th><th>{t('editor.type')}</th><th class="num">{t('results.difficulty')}</th><th class="num">{t('results.discrimination')}</th><th>{t('results.flags')}</th></tr></thead>
        <tbody>
          {#each items as it (it.pos)}
            <tr>
              <td>{it.pos}</td><td>{t(`type.${it.type as 'MCQ_SINGLE'}`)}</td><td class="num">{pct(it.difficulty)}</td>
              <td class="num">{it.discrimination === null ? '–' : it.discrimination.toFixed(2)}</td><td>{it.flags.map((f) => t(`results.flag.${f}`)).join(' · ')}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </article>
{:else}
  <p>{t('common.loading')}</p>
{/if}

<style>
  .toolbar {
    display: flex;
    justify-content: space-between;
    margin-bottom: var(--space-4);
  }
  a.btn {
    text-decoration: none;
  }
  .sheet {
    background: #fff;
    color: #111;
    width: 210mm;
    max-width: 100%;
    margin: 0 auto;
    padding: 15mm;
    box-shadow: 0 2px 12px rgb(0 0 0 / 0.12);
    font: 10.5pt/1.4 'Segoe UI', Tahoma, Arial, sans-serif;
  }
  h1 {
    font: 700 16pt/1.2 'Segoe UI', Tahoma, Arial, sans-serif;
    color: #0f4c5c;
    margin: 0;
  }
  h2 {
    font: 700 11.5pt/1.3 'Segoe UI', Tahoma, Arial, sans-serif;
    color: #0f4c5c;
    margin: 6mm 0 2mm;
  }
  .meta {
    color: #444;
    margin: 1mm 0 4mm;
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 2mm;
  }
  .kpis div {
    border: 1px solid #ccc;
    border-radius: 2mm;
    padding: 2mm;
    display: flex;
    flex-direction: column;
  }
  .kpis span {
    font-size: 8.5pt;
    color: #555;
  }
  .kpis strong {
    font-size: 13pt;
  }
  .bars {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2mm;
    height: 35mm;
    align-items: end;
  }
  .col {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    height: 100%;
    font-size: 8.5pt;
  }
  .bar {
    width: 70%;
    background: #0f4c5c;
    min-height: 1px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    padding: 1.2mm 2mm;
    border-bottom: 1px solid #ddd;
  }
  th {
    font-size: 8.5pt;
    color: #555;
  }
  .num {
    text-align: end;
  }
  tr {
    break-inside: avoid;
  }
  @media print {
    .sheet {
      width: auto;
      padding: 0;
      box-shadow: none;
    }
    @page {
      size: A4;
      margin: 15mm;
    }
  }
</style>
