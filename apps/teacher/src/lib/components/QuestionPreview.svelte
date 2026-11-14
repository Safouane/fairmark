<script lang="ts">
  import type { Question } from '@fairmark/core/schema';
  import Check from '@lucide/svelte/icons/check';
  import { richHtml } from '#lib/rich-html.ts';
  import { t } from '#lib/prefs.svelte.ts';

  let { question, objectives = [] }: { question: Question; objectives?: { id: string; code: string | null; title: string }[] } = $props();

  const p = $derived(question.payload);
  const blankLabels = $derived(p.type === 'BLANKS' ? Object.fromEntries(p.blanks.map((b) => [b.id, b.accept.join(' / ')])) : undefined);
  const linked = $derived(objectives.filter((o) => question.objectiveIds.includes(o.id)));
</script>

<article class="preview">
  <div class="meta">
    <span class="badge">{t(`type.${p.type}`)}</span>
    <span>{t(`diff.${question.difficulty}`)}</span>
    <span class="tabular">{t('bank.points', { n: question.points })}</span>
  </div>

  <div class="stem rich-content" use:richHtml={{ html: question.stemHtml, blanks: blankLabels }}></div>

  {#if p.type === 'MCQ_SINGLE' || p.type === 'MCQ_MULTI' || p.type === 'TRUE_FALSE'}
    <ul class="options">
      {#each p.options as o (o.id)}
        <li class:correct={o.correct}>
          <span class="mark" aria-hidden="true">{#if o.correct}<Check size={14} />{/if}</span>
          <span class="rich-content" use:richHtml={{ html: o.html }}></span>
          {#if o.correct}<span class="visually-hidden">({t('editor.correct')})</span>{/if}
        </li>
      {/each}
    </ul>
  {:else if p.type === 'MATCHING'}
    <table class="pairs">
      <tbody>
        {#each p.pairs as pair (pair.id)}
          <tr>
            <td class="rich-content" use:richHtml={{ html: pair.leftHtml }}></td>
            <td class="arrow" aria-hidden="true">→</td>
            <td class="rich-content" use:richHtml={{ html: pair.rightHtml }}></td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else if p.type === 'BLANKS'}
    {#if p.distractors.length}<p class="muted">{t('bank.distractors', { list: p.distractors.join(', ') })}</p>{/if}
  {:else}
    {#if question.modelAnswer}
      <div class="block">
        <h4>{t('editor.modelAnswer')}</h4>
        <p class="answer">{question.modelAnswer}</p>
      </div>
    {/if}
    {#if question.rubric?.length}
      <div class="block">
        <h4>{t('bank.criteria')}</h4>
        <ul class="rubric">
          {#each question.rubric as c (c.id)}
            <li><span>{c.description}</span><span class="tabular">{t('bank.points', { n: c.points })}</span></li>
          {/each}
        </ul>
      </div>
    {/if}
  {/if}

  {#if linked.length}
    <div class="objectives">
      {#each linked as o (o.id)}<span class="chip">{o.code ? `${o.code} · ` : ''}{o.title}</span>{/each}
    </div>
  {/if}
</article>

<style>
  .preview {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .meta {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    color: var(--text-muted);
    font-size: var(--text-xs);
    flex-wrap: wrap;
  }
  .badge {
    background: var(--primary-soft);
    color: var(--primary);
    border-radius: var(--radius-full);
    padding: 2px 10px;
    font-weight: 600;
  }
  .stem {
    font-size: var(--text-md);
    line-height: 1.6;
  }
  .options {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .options li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
  }
  .options li.correct {
    border-color: var(--success);
    color: var(--success);
    font-weight: 600;
  }
  .mark {
    width: 16px;
    display: inline-flex;
  }
  .pairs {
    border-collapse: collapse;
  }
  .pairs td {
    padding: 4px var(--space-2);
    border-bottom: 1px solid var(--border);
  }
  .arrow {
    color: var(--text-muted);
  }
  :global([dir='rtl']) .arrow {
    transform: scaleX(-1);
  }
  .block h4 {
    font: 600 var(--text-xs) / 1.4 var(--font-body);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    margin-bottom: 4px;
  }
  .answer {
    white-space: pre-wrap;
  }
  .rubric {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .rubric li {
    display: flex;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 4px 0;
    border-bottom: 1px dashed var(--border);
  }
  .objectives {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .chip {
    font-size: var(--text-xs);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-full);
    padding: 2px 10px;
    color: var(--text-muted);
  }
  .muted {
    color: var(--text-muted);
  }
  .stem :global(.blank) {
    display: inline-block;
    min-width: 4em;
    border-bottom: 2px solid var(--primary);
    color: var(--primary);
    font-weight: 600;
    text-align: center;
    padding: 0 4px;
  }
</style>
