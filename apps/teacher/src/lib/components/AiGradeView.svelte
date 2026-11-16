<script lang="ts">
  import type { AiDetail } from '@fairmark/db';
  import type { SnapshotItem } from '@fairmark/core/schema';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import { t } from '#lib/prefs.svelte.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  const sort = new TableSort<'criterion' | 'met' | 'points'>();

  let { ai, item }: { ai: AiDetail; item: SnapshotItem } = $props();

  const description = (id: string) => item.rubric?.find((c) => c.id === id)?.description ?? '';
  const metKey = (m: number) => (m >= 1 ? 'yes' : m > 0 ? 'partly' : 'no');
</script>

<div class="ai" class:review={ai.reviewReason !== null}>
  <p class="by">
    <Sparkles size={14} aria-hidden="true" />
    <span dir="auto">{t('ai.gradedBy', { model: ai.modelName })}</span>
    {#if ai.confidence !== null}<span class="muted">· {t('ai.confidence', { c: Math.round(ai.confidence * 100) })}</span>{/if}
    {#if ai.ms !== null}<span class="muted tabular">· {Math.round(ai.ms / 100) / 10} s</span>{/if}
    {#if ai.reviewReason}<span class="reason">{t(`ai.reason.${ai.reviewReason as 'unparseable'}`)}</span>{/if}
  </p>
  {#if ai.criteria.length}
    <table>
      <thead>
        <tr>
          <th aria-sort={sort.aria('criterion')}><SortButton {sort} key="criterion">{t('ai.criteria')}</SortButton></th>
          <th aria-sort={sort.aria('met')}><SortButton {sort} key="met">{t('sort.col.met')}</SortButton></th>
          <th class="num" aria-sort={sort.aria('points')}><SortButton {sort} key="points" align="end">pts</SortButton></th>
        </tr>
      </thead>
      <tbody>
        {#each sort.apply(ai.criteria, { criterion: (c) => description(c.id) || c.id, met: (c) => c.met, points: (c) => c.points }) as c (c.id)}
          <tr>
            <td>
              <span dir="auto">{description(c.id) || c.id}</span>
              {#if c.evidence && c.evidence !== 'none'}<q dir="auto">{c.evidence}</q>{/if}
            </td>
            <td><span class="met {metKey(c.met)}">{t(`ai.met.${metKey(c.met)}`)}</span></td>
            <td class="num tabular">{c.points}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  {#if ai.feedback}
    <p class="feedback"><strong>{t('ai.feedback')} :</strong> <span dir="auto">{ai.feedback}</span></p>
  {/if}
  <p class="muted small" dir="ltr">{ai.promptVersion}</p>
</div>

<style>
  .ai {
    border: 1px solid var(--border);
    border-inline-start: 3px solid var(--info);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    background: var(--surface-sunken);
  }
  .ai.review {
    border-inline-start-color: var(--warning);
  }
  p {
    margin: 0;
  }
  .by {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
    font-size: var(--text-sm);
  }
  .muted {
    color: var(--text-muted);
  }
  .small {
    font-size: var(--text-xs);
  }
  .reason {
    color: var(--warning);
    font-weight: 600;
    font-size: var(--text-xs);
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font-size: var(--text-sm);
  }
  th {
    text-align: start;
    font-weight: 600;
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  td,
  th {
    padding: 4px 6px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
  }
  .num {
    text-align: end;
  }
  q {
    display: block;
    color: var(--text-muted);
    font-style: italic;
    font-size: var(--text-xs);
  }
  .met {
    font-size: var(--text-xs);
    white-space: nowrap;
    font-weight: 600;
  }
  .met.yes {
    color: var(--success);
  }
  .met.partly {
    color: var(--warning);
  }
  .met.no {
    color: var(--danger);
  }
</style>
