<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { flattenObjectives, getQuestion, listBanks, listCurriculum, saveQuestion, type Bank } from '@fairmark/db';
  import { QuestionType } from '@fairmark/core/schema';
  import type { MessageKey } from '@fairmark/core/i18n';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import { app } from '#lib/app-state.svelte.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import RichEditor from '#lib/components/RichEditor.svelte';
  import { applyType, blankForm, localId, toForm, validate, type QuestionForm } from '#lib/question-form.ts';

  const id = $derived(page.params.id ?? 'new');
  const isNew = $derived(id === 'new');

  let banks = $state<Bank[]>([]);
  let objectives = $state<ReturnType<typeof flattenObjectives>>([]);
  let form = $state<QuestionForm | null>(null);
  let notFound = $state(false);
  let attempted = $state(false);
  let saving = $state(false);
  let objectiveQuery = $state('');
  let editorKey = $state(0);

  const labels = () => ({ true: t('editor.true'), false: t('editor.false') });

  $effect(() => {
    void id;
    void load();
  });

  async function load() {
    const db = await app.db;
    [banks, objectives] = await Promise.all([listBanks(db), listCurriculum(db).then(flattenObjectives)]);
    notFound = false;
    attempted = false;
    if (isNew) {
      const bankId = page.url.searchParams.get('bank') ?? banks[0]?.id ?? '';
      const type = QuestionType.safeParse(page.url.searchParams.get('type'));
      form = blankForm(bankId, type.success ? type.data : 'MCQ_SINGLE', labels());
    } else {
      const stored = await getQuestion(db, id);
      if (!stored) {
        notFound = true;
        form = null;
      } else form = toForm(stored.bankId, stored.question);
    }
    editorKey++;
  }

  const result = $derived(form ? validate(form) : null);
  const errorText: Record<string, MessageKey> = {
    stem: 'editor.err.stem',
    'options.empty': 'editor.err.options',
    'pairs.empty': 'editor.err.pairs',
    'blanks.accept': 'editor.err.blanks',
  };
  const errors = $derived(result && !result.ok ? result.errors.map((e) => (errorText[e] ? t(errorText[e]!) : e)) : []);

  const isChoice = $derived(form?.type === 'MCQ_SINGLE' || form?.type === 'MCQ_MULTI');
  const isOpen = $derived(form?.type === 'SHORT_ANSWER' || form?.type === 'ESSAY' || form?.type === 'CODE');
  const rubricSum = $derived(form ? form.rubric.reduce((s, c) => s + (Number(c.points) || 0), 0) : 0);
  const objectiveMatches = $derived.by(() => {
    if (!form) return [];
    const q = objectiveQuery.trim().toLowerCase();
    return objectives.filter((o) => !form!.objectiveIds.includes(o.id) && (!q || `${o.code ?? ''} ${o.title} ${o.path}`.toLowerCase().includes(q))).slice(0, 8);
  });

  function setType(type: (typeof QuestionType.options)[number]) {
    if (form) form = applyType(form, type, labels());
  }

  function syncBlanks(ids: string[]) {
    if (!form) return;
    const existing = new Map(form.blanks.map((b) => [b.id, b]));
    const next = ids.map((bid) => existing.get(bid) ?? { id: bid, accept: '', caseSensitive: false, ignoreArabicDiacritics: false });
    if (next.length !== form.blanks.length || next.some((b, i) => b.id !== form!.blanks[i]?.id)) form.blanks = next;
  }

  function setCorrect(i: number) {
    if (!form) return;
    if (form.type === 'MCQ_MULTI') form.options[i]!.correct = !form.options[i]!.correct;
    else form.options = form.options.map((o, j) => ({ ...o, correct: j === i }));
  }

  async function save() {
    attempted = true;
    if (!form || !result || !result.ok) return;
    saving = true;
    try {
      const saved = await saveQuestion(await app.db, { bankId: form.bankId, question: result.question });
      await app.changed();
      toasts.show(t('editor.saved'), { tone: 'success' });
      goto(`/bank?bank=${form.bankId}&q=${saved.id}`);
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error', ms: 8000 });
    } finally {
      saving = false;
    }
  }

  function onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      void save();
    }
  }
</script>

<svelte:head><title>{isNew ? t('editor.newTitle') : t('editor.editTitle')} · Fairmark</title></svelte:head>
<svelte:window onkeydown={onKey} />

<div class="page">
  <header class="head">
    <a class="btn ghost icon" href="/bank" aria-label={t('bank.title')}><ArrowLeft size={18} /></a>
    <h1>{isNew ? t('editor.newTitle') : t('editor.editTitle')}</h1>
    <span class="grow"></span>
    <a class="btn ghost" href="/bank">{t('editor.cancel')}</a>
    <button class="btn primary" onclick={save} disabled={saving || !form} title="Ctrl+S">{t('editor.save')}</button>
  </header>

  {#if notFound}
    <p class="muted">{t('editor.notFound')}</p>
  {:else if form}
    {#if banks.length === 0}<p class="warn" role="alert">{t('editor.needBank')}</p>{/if}

    <div class="grid">
      <section class="main-col">
        <div class="type-row" role="radiogroup" aria-label={t('editor.type')}>
          {#each QuestionType.options as ty (ty)}
            <button type="button" role="radio" aria-checked={form.type === ty} class:on={form.type === ty} onclick={() => setType(ty)}>{t(`type.${ty}`)}</button>
          {/each}
        </div>

        <div class="field">
          <span>{t('editor.stem')}</span>
          {#key editorKey}
            <RichEditor
              html={form.stemHtml}
              allowBlanks={form.type === 'BLANKS'}
              placeholder={t('editor.stemPlaceholder')}
              label={t('editor.stem')}
              onChange={(h) => form && (form.stemHtml = h)}
              onBlanks={syncBlanks}
            />
          {/key}
        </div>

        {#if isChoice || form.type === 'TRUE_FALSE'}
          <fieldset class="block">
            <legend>{t('editor.options')}</legend>
            {#if isChoice}<p class="hint">{t('editor.optionHint')}</p>{/if}
            {#each form.options as opt, i (opt.id)}
              <div class="option" class:correct={opt.correct}>
                <label class="check" title={t('editor.correct')}>
                  <input type={form.type === 'MCQ_MULTI' ? 'checkbox' : 'radio'} name="correct" checked={opt.correct} onchange={() => setCorrect(i)} />
                  <span class="visually-hidden">{t('editor.correct')}</span>
                </label>
                <input class="input" bind:value={opt.text} aria-label="{t('editor.options')} {i + 1}" readonly={form.type === 'TRUE_FALSE'} />
                {#if isChoice && form.options.length > 2}
                  <button class="btn ghost icon" aria-label={t('editor.remove')} onclick={() => form!.options.splice(i, 1)}><X size={16} /></button>
                {/if}
              </div>
            {/each}
            {#if isChoice && form.options.length < 12}
              <button class="btn ghost" onclick={() => form!.options.push({ id: localId('o'), text: '', correct: false })}><Plus size={16} /> {t('editor.addOption')}</button>
            {/if}
          </fieldset>
        {:else if form.type === 'MATCHING'}
          <fieldset class="block">
            <legend>{t('editor.pairs')}</legend>
            <p class="hint">{t('editor.pairHint')}</p>
            {#each form.pairs as pair, i (pair.id)}
              <div class="pair">
                <input class="input" bind:value={pair.left} placeholder={t('editor.left')} aria-label="{t('editor.left')} {i + 1}" />
                <span class="arrow" aria-hidden="true">→</span>
                <input class="input" bind:value={pair.right} placeholder={t('editor.right')} aria-label="{t('editor.right')} {i + 1}" />
                {#if form.pairs.length > 2}
                  <button class="btn ghost icon" aria-label={t('editor.remove')} onclick={() => form!.pairs.splice(i, 1)}><X size={16} /></button>
                {/if}
              </div>
            {/each}
            {#if form.pairs.length < 12}
              <button class="btn ghost" onclick={() => form!.pairs.push({ id: localId('p'), left: '', right: '' })}><Plus size={16} /> {t('editor.addPair')}</button>
            {/if}
          </fieldset>
        {:else if form.type === 'BLANKS'}
          <fieldset class="block">
            <legend>{t('editor.blanks')}</legend>
            {#if form.blanks.length === 0}<p class="hint">{t('editor.blanksHint')}</p>{/if}
            {#each form.blanks as b (b.id)}
              <div class="blank-row">
                <span class="blank-id">{b.id}</span>
                <label class="field grow-1">
                  <span>{t('editor.accept')}</span>
                  <textarea class="textarea" rows="2" bind:value={b.accept}></textarea>
                </label>
                <div class="blank-opts">
                  <label class="check"><input type="checkbox" bind:checked={b.caseSensitive} /> {t('editor.caseSensitive')}</label>
                  <label class="check"><input type="checkbox" bind:checked={b.ignoreArabicDiacritics} /> {t('editor.ignoreHarakat')}</label>
                </div>
              </div>
            {/each}
            <div class="row">
              <label class="field">
                <span>{t('editor.mode')}</span>
                <select class="select" bind:value={form.blankMode}>
                  <option value="typed">{t('editor.mode.typed')}</option>
                  <option value="wordbank">{t('editor.mode.wordbank')}</option>
                </select>
              </label>
              {#if form.blankMode === 'wordbank'}
                <label class="field grow-1">
                  <span>{t('editor.distractors')}</span>
                  <textarea class="textarea" rows="2" bind:value={form.distractors}></textarea>
                </label>
              {/if}
            </div>
          </fieldset>
        {:else if isOpen}
          <fieldset class="block">
            <legend>{t('editor.modelAnswer')}</legend>
            <textarea class="textarea" rows="4" bind:value={form.modelAnswer} aria-label={t('editor.modelAnswer')}></textarea>
          </fieldset>
          <fieldset class="block">
            <legend>{t('editor.rubric')}</legend>
            {#each form.rubric as c, i (c.id)}
              <div class="criterion">
                <input class="input grow-1" bind:value={c.description} placeholder={t('editor.criterion')} aria-label="{t('editor.criterion')} {i + 1}" />
                <input class="input pts" type="number" min="0.25" step="0.25" bind:value={c.points} aria-label={t('editor.points')} />
                {#if form.rubric.length > 1}
                  <button class="btn ghost icon" aria-label={t('editor.remove')} onclick={() => form!.rubric.splice(i, 1)}><X size={16} /></button>
                {/if}
              </div>
            {/each}
            <div class="row">
              <button class="btn ghost" onclick={() => form!.rubric.push({ id: localId('c'), description: '', points: 1 })}><Plus size={16} /> {t('editor.addCriterion')}</button>
              <span class="hint tabular" class:mismatch={rubricSum !== Number(form.points)}>{t('editor.criteriaSum', { sum: rubricSum, max: form.points })}</span>
            </div>
            {#if form.type === 'CODE'}
              <label class="field"><span>{t('editor.language')}</span><input class="input" bind:value={form.language} placeholder="python" dir="ltr" /></label>
            {/if}
          </fieldset>
        {/if}
      </section>

      <aside class="side-col">
        <label class="field">
          <span>{t('editor.bank')}</span>
          <select class="select" bind:value={form.bankId}>
            {#each banks as b (b.id)}<option value={b.id}>{b.name}</option>{/each}
          </select>
        </label>
        <div class="row">
          <label class="field grow-1">
            <span>{t('editor.difficulty')}</span>
            <select class="select" bind:value={form.difficulty}>
              {#each ['EASY', 'MEDIUM', 'HARD'] as const as d (d)}<option value={d}>{t(`diff.${d}`)}</option>{/each}
            </select>
          </label>
          <label class="field pts-field">
            <span>{t('editor.points')}</span>
            <input class="input" type="number" min="0.25" max="100" step="0.25" bind:value={form.points} />
          </label>
        </div>

        <div class="field">
          <span>{t('editor.objectives')}</span>
          <div class="chips">
            {#each form.objectiveIds as oid (oid)}
              {@const o = objectives.find((x) => x.id === oid)}
              <span class="chip">
                {o ? `${o.code ? `${o.code} · ` : ''}${o.title}` : oid}
                <button aria-label={t('editor.remove')} onclick={() => (form!.objectiveIds = form!.objectiveIds.filter((x) => x !== oid))}><X size={12} /></button>
              </span>
            {/each}
          </div>
          <input class="input" bind:value={objectiveQuery} placeholder={t('editor.addObjective')} aria-label={t('editor.addObjective')} />
          {#if objectiveQuery.trim() || form.objectiveIds.length === 0}
            <ul class="suggest">
              {#each objectiveMatches as o (o.id)}
                <li>
                  <button
                    onclick={() => {
                      form!.objectiveIds = [...form!.objectiveIds, o.id];
                      objectiveQuery = '';
                    }}
                  >
                    <strong>{o.code ?? ''}</strong> {o.title}
                    <small>{o.path}</small>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>

        {#if attempted && errors.length}
          <div class="errors" role="alert">
            <strong>{t('editor.fix')}</strong>
            <ul>{#each errors as e (e)}<li>{e}</li>{/each}</ul>
          </div>
        {/if}
      </aside>
    </div>
  {:else}
    <p class="muted">{t('common.loading')}</p>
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
    gap: var(--space-3);
  }
  h1 {
    font-size: var(--text-xl);
  }
  .grow {
    flex: 1;
  }
  .grow-1 {
    flex: 1;
  }
  a.btn {
    text-decoration: none;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 300px;
    gap: var(--space-5);
    align-items: start;
  }
  .main-col,
  .side-col {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }
  .side-col {
    position: sticky;
    top: 72px;
  }
  .type-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .type-row button {
    border: 1px solid var(--border-strong);
    background: var(--surface);
    border-radius: var(--radius-full);
    padding: 5px 12px;
    cursor: pointer;
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: 600;
  }
  .type-row button.on {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-fg);
  }
  .block {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    padding: var(--space-4);
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  legend {
    font: 600 var(--text-xs) / 1.4 var(--font-body);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    padding: 0 4px;
  }
  .hint {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .hint.mismatch {
    color: var(--warning);
  }
  .option,
  .pair,
  .criterion,
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .row {
    flex-wrap: wrap;
    align-items: flex-end;
  }
  .option .input,
  .pair .input {
    flex: 1;
  }
  .option.correct .input {
    border-color: var(--success);
  }
  .arrow {
    color: var(--text-muted);
  }
  :global([dir='rtl']) .arrow {
    transform: scaleX(-1);
  }
  .pts {
    width: 90px;
  }
  .pts-field {
    width: 100px;
  }
  .blank-row {
    display: flex;
    gap: var(--space-3);
    align-items: flex-start;
    border-bottom: 1px dashed var(--border);
    padding-bottom: var(--space-3);
  }
  .blank-id {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    color: var(--primary);
    border: 1px dashed var(--primary);
    border-radius: var(--radius-sm);
    padding: 6px 8px;
    margin-top: 20px;
  }
  .blank-opts {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-top: 20px;
    font-size: var(--text-xs);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--text-xs);
    background: var(--primary-soft);
    color: var(--primary);
    border-radius: var(--radius-full);
    padding: 2px 4px 2px 10px;
  }
  .chip button {
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
    display: inline-flex;
    padding: 2px;
  }
  .suggest {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    max-height: 260px;
    overflow-y: auto;
  }
  .suggest button {
    display: block;
    width: 100%;
    text-align: start;
    border: 0;
    background: none;
    padding: 6px var(--space-3);
    cursor: pointer;
    color: var(--text);
  }
  .suggest button:hover {
    background: var(--primary-soft);
  }
  .suggest small {
    display: block;
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .errors {
    border: 1px solid var(--danger);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
    color: var(--danger);
    background: color-mix(in srgb, var(--danger) 6%, var(--surface));
  }
  .errors ul {
    margin: 4px 0 0;
    padding-inline-start: 18px;
  }
  .warn {
    color: var(--warning);
  }
  .muted {
    color: var(--text-muted);
  }
  @media (max-width: 1100px) {
    .grid {
      grid-template-columns: 1fr;
    }
    .side-col {
      position: static;
    }
  }
</style>
