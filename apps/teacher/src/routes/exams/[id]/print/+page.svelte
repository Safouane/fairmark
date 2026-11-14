<script lang="ts">
  import { page } from '$app/state';
  import { getExamVersion } from '@fairmark/db';
  import { seededShuffle } from '@fairmark/core/exam';
  import type { ExamSnapshot, SnapshotItem } from '@fairmark/core/schema';
  import { dirOf } from '@fairmark/core/i18n';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Printer from '@lucide/svelte/icons/printer';
  import { app } from '#lib/app-state.svelte.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import { richHtml } from '#lib/rich-html.ts';

  const examId = $derived(page.params.id!);
  const versionId = $derived(page.url.searchParams.get('v') ?? '');
  let snapshot = $state<ExamSnapshot | null>(null);
  let withKey = $state(false);

  $effect(() => {
    const v = versionId;
    void (async () => (snapshot = (await getExamVersion(await app.db, v))?.snapshot ?? null))();
  });

  const total = $derived(snapshot?.items.reduce((s, i) => s + i.points, 0) ?? 0);
  const LINES: Record<string, number> = { SHORT_ANSWER: 4, ESSAY: 14, CODE: 12 };

  function blankLabels(item: SnapshotItem): Record<string, string> | undefined {
    if (item.payload.type !== 'BLANKS') return undefined;
    return Object.fromEntries(item.payload.blanks.map((b) => [b.id, withKey ? b.accept.join(' / ') : ' '.repeat(18)]));
  }
</script>

<svelte:head><title>{snapshot?.title ?? ''} · {t('builder.print')}</title></svelte:head>

<div class="toolbar no-print">
  <a class="btn ghost" href="/exams/{examId}"><ArrowLeft size={16} /> {t('print.back')}</a>
  <label class="check"><input type="checkbox" bind:checked={withKey} /> {t('print.showKey')}</label>
  <button class="btn primary" onclick={() => window.print()}><Printer size={16} /> {t('print.print')}</button>
</div>

{#if snapshot}
  <article class="sheet" lang={snapshot.lang} dir={dirOf(snapshot.lang)}>
    <header class="sheet-head">
      <h1>{snapshot.title}{withKey ? ` — ${t('print.answerKey')}` : ''}</h1>
      <div class="ids">
        <span>{t('print.name')} <span class="line wide"></span></span>
        <span>{t('print.class')} <span class="line"></span></span>
        <span>{t('print.date')} <span class="line"></span></span>
      </div>
      <p class="meta">{t('print.duration', { n: snapshot.durationMin })} · {t('print.total', { n: total })} · v{snapshot.n}</p>
    </header>

    {#each snapshot.items as item, i (item.pos)}
      {@const p = item.payload}
      <section class="q">
        <h2><span>{t('question.label', { n: i + 1 })}</span><span class="pts">({t('bank.points', { n: item.points })})</span></h2>
        <div class="rich-content stem" use:richHtml={{ html: item.stemHtml, blanks: blankLabels(item) }}></div>

        {#if p.type === 'MCQ_SINGLE' || p.type === 'MCQ_MULTI' || p.type === 'TRUE_FALSE'}
          <ul class="opts">
            {#each p.type === 'TRUE_FALSE' ? p.options : seededShuffle(p.options, `${snapshot.examVersionId}:print:${item.pos}`) as o (o.id)}
              <li><span class="box" class:ticked={withKey && o.correct}>{withKey && o.correct ? '✓' : ''}</span><span class="rich-content" use:richHtml={{ html: o.html }}></span></li>
            {/each}
          </ul>
        {:else if p.type === 'MATCHING'}
          {@const rights = seededShuffle(p.pairs, `${snapshot.examVersionId}:print:${item.pos}:r`)}
          <table class="match">
            <tbody>
              {#each p.pairs as pair, k (pair.id)}
                {@const r = rights[k]!}
                <tr>
                  <td class="rich-content" use:richHtml={{ html: pair.leftHtml }}></td>
                  <td class="dot">{withKey ? String.fromCharCode(97 + rights.indexOf(pair)) : '•'}</td>
                  <td class="gap"></td>
                  <td class="dot">{String.fromCharCode(97 + k)}</td>
                  <td class="rich-content" use:richHtml={{ html: r.rightHtml }}></td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else if p.type === 'BLANKS'}
          {#if p.mode === 'wordbank'}
            <p class="wordbank">{t('print.wordbank', { list: [...new Set([...p.blanks.map((b) => b.accept[0]!), ...p.distractors])].sort().join(' · ') })}</p>
          {/if}
        {:else}
          {#if withKey && item.modelAnswer}
            <p class="key">{item.modelAnswer}</p>
          {:else}
            <div class="lines" style:--n={LINES[p.type] ?? 4}></div>
          {/if}
          {#if withKey && item.rubric?.length}
            <ul class="rubric">{#each item.rubric as c (c.id)}<li>{c.description} — {t('bank.points', { n: c.points })}</li>{/each}</ul>
          {/if}
        {/if}
      </section>
    {/each}
  </article>
{:else}
  <p>{t('common.loading')}</p>
{/if}

<style>
  .toolbar {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
  }
  .toolbar .btn.primary {
    margin-inline-start: auto;
  }
  a.btn {
    text-decoration: none;
  }
  /* A4 sheet: 210 mm wide, printed with 15 mm margins. */
  .sheet {
    background: #fff;
    color: #111;
    width: 210mm;
    max-width: 100%;
    margin: 0 auto;
    padding: 15mm;
    box-shadow: 0 2px 12px rgb(0 0 0 / 0.12);
    font: 11pt/1.45 'Segoe UI', Tahoma, Arial, sans-serif;
  }
  .sheet-head {
    border-bottom: 2px solid #0f4c5c;
    padding-bottom: 6mm;
    margin-bottom: 6mm;
  }
  h1 {
    font: 700 16pt/1.2 'Segoe UI', Tahoma, Arial, sans-serif;
    margin: 0 0 4mm;
    color: #0f4c5c;
  }
  .ids {
    display: flex;
    gap: 6mm;
    flex-wrap: wrap;
  }
  .line {
    display: inline-block;
    min-width: 30mm;
    border-bottom: 1px dotted #555;
  }
  .line.wide {
    min-width: 70mm;
  }
  .meta {
    margin: 3mm 0 0;
    color: #444;
    font-size: 9.5pt;
  }
  .q {
    break-inside: avoid;
    margin-bottom: 7mm;
  }
  h2 {
    display: flex;
    gap: 3mm;
    font: 700 11pt/1.3 'Segoe UI', Tahoma, Arial, sans-serif;
    margin: 0 0 2mm;
    color: #0f4c5c;
  }
  .pts {
    font-weight: 400;
    color: #444;
  }
  .stem :global(.blank) {
    border-bottom: 1px solid #111;
    min-width: 25mm;
    color: #0f4c5c;
  }
  .opts {
    list-style: none;
    margin: 2mm 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 1.5mm;
  }
  .opts li {
    display: flex;
    align-items: center;
    gap: 3mm;
  }
  .box {
    width: 4mm;
    height: 4mm;
    border: 1px solid #111;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 8pt;
    flex: none;
  }
  .match {
    border-collapse: collapse;
    margin-top: 2mm;
  }
  .match td {
    padding: 1.5mm 2mm;
    vertical-align: middle;
  }
  .gap {
    width: 25mm;
  }
  .dot {
    font-weight: 700;
    color: #0f4c5c;
  }
  .wordbank,
  .key {
    border: 1px solid #999;
    padding: 2mm 3mm;
    border-radius: 2mm;
    white-space: pre-wrap;
  }
  .lines {
    height: calc(var(--n) * 8mm);
    background: repeating-linear-gradient(to bottom, transparent 0, transparent calc(8mm - 1px), #bbb calc(8mm - 1px), #bbb 8mm);
    margin-top: 2mm;
  }
  .rubric {
    font-size: 9.5pt;
    color: #333;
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
