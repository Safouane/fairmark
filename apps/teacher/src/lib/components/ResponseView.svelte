<script lang="ts">
  import type { SnapshotItem } from '@fairmark/core/schema';
  import { normalizeAnswer } from '@fairmark/core/grading';
  import Check from '@lucide/svelte/icons/check';
  import X from '@lucide/svelte/icons/x';
  import { richHtml } from '#lib/rich-html.ts';
  import { t } from '#lib/prefs.svelte.ts';

  /**
   * A student's answer, shown next to what was expected. Student text is always rendered as text.
   * `paper`: a copy marked from paper, whose points and criteria are stored as `{ paper: mark }`.
   */
  let { item, response, paper = false }: { item: SnapshotItem; response: unknown; paper?: boolean } = $props();

  const p = $derived(item.payload);
  const asRecord = (r: unknown): Record<string, string> => (r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, string>) : {});
  const chosen = $derived(Array.isArray(response) ? (response as string[]) : typeof response === 'string' ? [response] : []);
  const pairByToken = $derived(Object.fromEntries(Object.entries(item.matchTokens ?? {}).map(([pairId, tk]) => [tk, pairId])));
  const paperMark = $derived(
    paper && response && typeof response === 'object' && 'paper' in response ? ((response as { paper: { points?: number; criteria?: Record<string, number> } }).paper ?? null) : null,
  );
</script>

{#if paperMark?.criteria}
  <p class="paper">{t('results.paperCriteria')}</p>
  <ul class="crit">
    {#each item.rubric ?? [] as c (c.id)}<li dir="auto">{c.description} — <span class="tabular">{paperMark.criteria[c.id] ?? 0} / {c.points}</span></li>{/each}
  </ul>
{:else if paperMark}
  <p class="paper">{t('results.paperMark', { points: paperMark.points ?? 0 })}</p>
{:else if response === undefined || response === null || (typeof response === 'string' && !response.trim())}
  <p class="none">{t('results.noAnswer')}</p>
{:else if p.type === 'MCQ_SINGLE' || p.type === 'MCQ_MULTI' || p.type === 'TRUE_FALSE'}
  <ul class="opts">
    {#each p.options as o (o.id)}
      {@const picked = chosen.includes(o.id)}
      <li class:picked class:correct={o.correct} class:wrong={picked && !o.correct}>
        <span class="mark" aria-hidden="true">{#if picked}{#if o.correct}<Check size={14} />{:else}<X size={14} />{/if}{/if}</span>
        <span class="rich-content" use:richHtml={{ html: o.html }}></span>
        {#if picked}<span class="visually-hidden">({t('results.chosen')})</span>{/if}
        {#if o.correct}<span class="tag">{t('editor.correct')}</span>{/if}
      </li>
    {/each}
  </ul>
{:else if p.type === 'MATCHING'}
  {@const given = asRecord(response)}
  {@const hasTokens = !!item.matchTokens && Object.keys(item.matchTokens).length > 0}
  <table class="pairs">
    <tbody>
      {#each p.pairs as pair (pair.id)}
        {@const rawVal = Object.hasOwn(given, pair.id) ? given[pair.id]! : ''}
        {@const picked = hasTokens ? (Object.hasOwn(pairByToken, rawVal) ? pairByToken[rawVal] : undefined) : rawVal || undefined}
        {@const pickedPair = p.pairs.find((x) => x.id === picked)}
        <tr class:ok={picked === pair.id} class:ko={picked !== pair.id}>
          <td class="rich-content" use:richHtml={{ html: pair.leftHtml }}></td>
          <td aria-hidden="true">→</td>
          <td>{#if pickedPair}<span class="rich-content" use:richHtml={{ html: pickedPair.rightHtml }}></span>{:else}<em>{t('results.noAnswer')}</em>{/if}</td>
          <td class="mark">{#if picked === pair.id}<Check size={14} />{:else}<X size={14} /> <span class="expected rich-content" use:richHtml={{ html: pair.rightHtml }}></span>{/if}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{:else if p.type === 'BLANKS'}
  {@const given = asRecord(response)}
  <ul class="blanks">
    {#each p.blanks as b, i (b.id)}
      {@const val = given[b.id] ?? ''}
      {@const ok = !!val.trim() && b.accept.some((a) => normalizeAnswer(a, b) === normalizeAnswer(val, b))}
      <li class:ok class:ko={!ok}>
        <span class="n">#{i + 1}</span>
        <span class="given">{val || '—'}</span>
        <span class="mark">{#if ok}<Check size={14} />{:else}<X size={14} />{/if}</span>
        {#if !ok}<span class="expected">{t('bank.accepts', { list: b.accept.join(' / ') })}</span>{/if}
      </li>
    {/each}
  </ul>
{:else}
  <pre class="text" class:code={p.type === 'CODE'} dir="auto">{String(response)}</pre>
{/if}

<style>
  .none,
  .paper {
    color: var(--text-muted);
    font-style: italic;
  }
  .crit {
    margin: 0;
    padding-inline-start: var(--space-5);
    font-size: var(--text-sm);
  }
  .opts,
  .blanks {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .opts li,
  .blanks li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 4px var(--space-2);
    border-radius: var(--radius-sm);
  }
  .opts li.picked {
    background: var(--primary-soft);
    font-weight: 600;
  }
  .opts li.wrong,
  .blanks li.ko,
  .pairs tr.ko {
    color: var(--danger);
  }
  .opts li.picked.correct,
  .blanks li.ok,
  .pairs tr.ok {
    color: var(--success);
  }
  .mark {
    width: 16px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .tag {
    font-size: var(--text-xs);
    color: var(--success);
    border: 1px solid var(--success);
    border-radius: var(--radius-full);
    padding: 0 8px;
    margin-inline-start: auto;
    font-weight: 600;
  }
  .pairs {
    border-collapse: collapse;
  }
  .pairs td {
    padding: 4px var(--space-2);
    border-bottom: 1px solid var(--border);
  }
  .pairs .mark {
    width: auto;
  }
  .expected {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .n {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .given {
    font-family: var(--font-mono);
  }
  .text {
    white-space: pre-wrap;
    font-family: inherit;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
    margin: 0;
    color: var(--text);
  }
  .text.code {
    font-family: var(--font-mono);
    direction: ltr;
    text-align: left;
  }
</style>
