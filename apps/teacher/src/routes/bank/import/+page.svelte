<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { SvelteMap } from 'svelte/reactivity';
  import { aiInstructions, type ImportIssue, type ParsedQuestionFile } from '@fairmark/core/exchange';
  import type { MessageKey } from '@fairmark/core/i18n';
  import { mediaIdsInHtml } from '@fairmark/core/media';
  import { flattenObjectives, importQuestionFile, listBanks, listCurriculum, objectiveCodeIndex, putMedia, questionDedupIndex, type Bank, type ExamEntry } from '@fairmark/db';
  import { parseQuestionFile } from '@fairmark/core/exchange';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Copy from '@lucide/svelte/icons/copy';
  import FileUp from '@lucide/svelte/icons/file-up';
  import ImagePlus from '@lucide/svelte/icons/image-plus';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CopyX from '@lucide/svelte/icons/copy-x';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { pickFiles } from '#lib/media/pick.ts';
  import { checkAll, prepareChosen, prepareImages, sourceFromFiles, sourceFromText, SourceError, type ImportRow, type ImportSource, type PreparedImage } from '#lib/question-import.ts';
  import VirtualList from '#lib/components/VirtualList.svelte';
  import QuestionPreview from '#lib/components/QuestionPreview.svelte';

  type Filter = 'all' | 'errors' | 'warnings' | 'duplicates' | 'images';

  let stage = $state<'start' | 'loading' | 'review'>('start');
  let problem = $state<string | null>(null);
  let progress = $state<{ done: number; total: number } | null>(null);
  let pasted = $state('');
  let dragging = $state(false);

  // AI instructions
  let objectives = $state<ReturnType<typeof flattenObjectives>>([]);
  let withObjectives = $state(true);
  let showPrompt = $state(false);
  const coded = $derived(objectives.filter((o) => o.code));
  const prompt = $derived(aiInstructions(prefs.lang, withObjectives ? coded.map((o) => ({ code: o.code!, title: o.title })) : []));

  // Loaded file
  let source = $state.raw<ImportSource | null>(null);
  let file = $state.raw<ParsedQuestionFile | null>(null);
  let images = $state.raw(new Map<string, PreparedImage>());
  let failedImages = $state<string[]>([]);
  let rows = $state.raw<ImportRow[]>([]);
  const overrides = new SvelteMap<number, boolean>();
  let banks = $state<Bank[]>([]);
  const FROM_FILE = '__file__';
  let bankChoice = $state(''); // '' = new bank, FROM_FILE = the banks named on each question
  let newBankName = $state('');
  let makeExam = $state(false);
  let examTitle = $state('');
  let examDuration = $state(55);
  let filter = $state<Filter>('all');
  let selected = $state(-1);
  let busy = $state(false);

  let codeIndex = new Map<string, string>();
  let dedup = new Map<string, { id: string; bankId: string }>();

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      [objectives, banks] = await Promise.all([listCurriculum(db).then(flattenObjectives), listBanks(db)]);
    })();
  });

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      toasts.show(t('import.copied'), { tone: 'success' });
    } catch {
      showPrompt = true;
      toasts.show(t('import.copyFailed'), { tone: 'error' });
    }
  }

  /** The bank the page was opened from (Import in a bank's view). */
  const targetBank = $derived(banks.find((b) => b.id === page.url.searchParams.get('bank')) ?? null);

  const included = (i: number): boolean => !!rows[i]?.item.question && (overrides.get(i) ?? rows[i]!.include);

  function recheck() {
    if (!file) return;
    rows = checkAll(file, { lang: prefs.lang, images, objectives: codeIndex, dedup, bankNames: new Map(banks.map((b) => [b.id, b.name])) });
  }

  async function load(src: ImportSource) {
    problem = null;
    const parsed = parseQuestionFile(src.text);
    if (!parsed.ok) {
      problem = parsed.reason === 'shape' ? t('import.err.shape') : parsed.line ? t('import.err.json', { line: parsed.line }) : t('import.err.jsonNoLine');
      return;
    }
    stage = 'loading';
    progress = null;
    try {
      const db = await app.db;
      const [codes, index, bankList] = await Promise.all([objectiveCodeIndex(db), questionDedupIndex(db), listBanks(db)]);
      codeIndex = codes;
      dedup = index;
      banks = bankList;
      const prepared = await prepareImages(parsed.file, src, new Map(), (done, total) => (progress = { done, total }));
      source = src;
      file = parsed.file;
      images = prepared.images;
      failedImages = prepared.failed;
      overrides.clear();
      recheck();

      const wanted = parsed.file.bank?.toLowerCase();
      const match = wanted ? banks.find((b) => b.name.toLowerCase() === wanted) : null;
      // Opened from inside a bank: the questions are added to that bank, whatever the file says.
      const opened = banks.find((b) => b.id === page.url.searchParams.get('bank'));
      bankChoice = opened?.id ?? (rows.some((r) => r.item.bank) ? FROM_FILE : (match?.id ?? (wanted ? '' : (banks[0]?.id ?? ''))));
      newBankName = parsed.file.bank ?? src.name.replace(/\.(json|zip|txt)$/i, '').replace(/[_-]+/g, ' ').trim();
      makeExam = !!parsed.file.exam;
      examTitle = parsed.file.exam?.title ?? '';
      examDuration = parsed.file.exam?.durationMin ?? 55;
      filter = 'all';
      selected = rows.length ? 0 : -1;
      stage = 'review';
    } catch (err) {
      problem = errorMessage(err);
      stage = 'start';
    }
  }

  async function fromFiles(list: File[]) {
    if (!list.length) return;
    try {
      await load(await sourceFromFiles(list));
    } catch (err) {
      problem = err instanceof SourceError ? t(err.key) : errorMessage(err);
      stage = 'start';
    }
  }

  async function choose() {
    await fromFiles(await pickFiles('.json,.zip,.txt,application/json,image/*,.svg', true));
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    void fromFiles([...(e.dataTransfer?.files ?? [])]);
  }

  function restart() {
    stage = 'start';
    source = null;
    file = null;
    rows = [];
    problem = null;
  }

  // ── Review ───────────────────────────────────────────────────────────────────────────────

  const isError = (r: ImportRow) => !r.item.question;
  const isDup = (r: ImportRow) => !!r.inBank || r.repeatOf !== null;
  const hasWarning = (r: ImportRow) => !!r.item.question && r.item.issues.some((i) => i.level === 'warning' && i.code !== 'duplicateBank' && i.code !== 'duplicateFile');
  const missing = (r: ImportRow) => r.item.missingImages.length > 0;

  const counts = $derived({
    all: rows.length,
    errors: rows.filter(isError).length,
    warnings: rows.filter(hasWarning).length,
    duplicates: rows.filter(isDup).length,
    images: rows.filter(missing).length,
  });
  const nIncluded = $derived(rows.reduce((n, _, i) => n + (included(i) ? 1 : 0), 0));
  const visible = $derived(
    rows
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => filter === 'all' || (filter === 'errors' ? isError(r) : filter === 'warnings' ? hasWarning(r) : filter === 'duplicates' ? isDup(r) : missing(r))),
  );
  const current = $derived(selected >= 0 ? rows[selected] : undefined);
  /** Banks named on the questions themselves (a file exported with every bank). */
  const fileBanks = $derived([...new Set(rows.map((r) => r.item.bank).filter((b): b is string => !!b))]);
  const perQuestion = $derived(bankChoice === FROM_FILE);
  const needsDefault = $derived(!perQuestion || rows.some((r, i) => included(i) && !r.item.bank));
  const missingNames = $derived([...new Set(rows.flatMap((r) => r.item.missingImages))]);

  const issueText = (i: ImportIssue) => t(`import.issue.${i.code}` as MessageKey, i.params);
  const snippetOf = (r: ImportRow) => {
    const raw = file?.questions[r.item.index - 1] as Record<string, unknown> | undefined;
    const text = typeof raw?.text === 'string' ? raw.text : typeof raw?.question === 'string' ? raw.question : '';
    return text.replace(/\s+/g, ' ').slice(0, 160) || '—';
  };

  async function addImageFor(name: string) {
    const [f] = await pickFiles('image/*,.svg');
    if (!f) return;
    try {
      const img = await prepareChosen(f);
      images = new Map(images).set(name, img);
      recheck();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  /** Several pictures at once, matched to the missing names by file name. */
  async function addImages() {
    const list = await pickFiles('image/*,.svg', true);
    if (!list.length) return;
    const next = new Map(images);
    for (const f of list) {
      const name = missingNames.find((n) => n.split(/[\\/]/).pop()!.toLowerCase() === f.name.toLowerCase());
      if (!name) continue;
      try {
        next.set(name, await prepareChosen(f));
      } catch {
        failedImages = [...failedImages, f.name];
      }
    }
    images = next;
    recheck();
  }

  async function runImport() {
    if (!file || !source || busy) return;
    busy = true;
    try {
      const db = await app.db;
      const keep = rows.map((r, i) => ({ r, i })).filter(({ i }) => included(i));
      const used = new Set(keep.flatMap(({ r }) => mediaIdsInHtml(r.item.question!.stemHtml)));
      const stored = new Set<string>();
      for (const img of images.values()) {
        if (!used.has(img.sha256) || stored.has(img.sha256)) continue;
        await putMedia(db, { bytes: img.bytes, width: img.width, height: img.height });
        stored.add(img.sha256);
      }
      const position = new Map(keep.map(({ i }, k) => [i, k]));
      const items: ExamEntry[] = [];
      rows.forEach((r, i) => {
        if (position.has(i)) items.push({ kind: 'new', index: position.get(i)! });
        else if (r.inBank && r.item.question) items.push({ kind: 'existing', questionId: r.inBank.id });
      });
      const result = await importQuestionFile(db, {
        bank: bankChoice && !perQuestion ? { id: bankChoice } : { name: newBankName.trim() || t('import.pasted') },
        bankNames: perQuestion ? keep.map(({ r }) => r.item.bank) : undefined,
        questions: keep.map(({ r }) => r.item.question!),
        exam: makeExam && examTitle.trim() ? { title: examTitle, durationMin: examDuration, lang: file.language ?? prefs.lang, items } : null,
        source: { name: source.name, sha256: source.sha256 },
        skipped: {
          errors: counts.errors,
          duplicates: rows.filter((r, i) => isDup(r) && !included(i)).length,
          unticked: rows.filter((r, i) => !isError(r) && !isDup(r) && !included(i)).length,
        },
      });
      await app.changed();
      const bankName = bankChoice && !perQuestion ? (banks.find((b) => b.id === bankChoice)?.name ?? '') : newBankName.trim();
      const usedBanks = perQuestion ? new Set(keep.map(({ r }) => (r.item.bank ?? '').toLowerCase())).size : 1;
      if (result.examId) {
        toasts.show(t('import.doneExam', { n: keep.length, title: examTitle.trim() }), { tone: 'success', ms: 8000 });
        goto(`/exams/${result.examId}`);
      } else {
        toasts.show(usedBanks > 1 ? t('import.doneBanks', { n: keep.length, b: usedBanks, created: result.createdBanks.length }) : t('import.done', { n: keep.length, bank: perQuestion ? (keep[0]?.r.item.bank ?? bankName) : bankName }), { tone: 'success', ms: 8000 });
        goto(usedBanks > 1 ? '/bank' : `/bank?bank=${result.bankId}`);
      }
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error', ms: 10_000 });
    } finally {
      busy = false;
    }
  }

  const canImport = $derived(!busy && (nIncluded > 0 || (makeExam && counts.duplicates > 0)) && (!needsDefault || (bankChoice !== '' && !perQuestion) || newBankName.trim() !== '') && (!makeExam || examTitle.trim() !== ''));

  function onKey(e: KeyboardEvent) {
    if (stage !== 'review' || (e.target as HTMLElement).closest('input, textarea, select, button')) return;
    const at = visible.findIndex((v) => v.i === selected);
    if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      selected = visible[Math.min(visible.length - 1, at + 1)]?.i ?? selected;
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      selected = visible[Math.max(0, at - 1)]?.i ?? selected;
    } else if (e.key === ' ' && current?.item.question) {
      e.preventDefault();
      overrides.set(selected, !included(selected));
    }
  }
</script>

<svelte:head><title>{t('import.title')} · Fairmark</title></svelte:head>
<svelte:window onkeydown={onKey} />

<div class="import">
  <header class="head">
    <a class="btn ghost" href="/bank"><ArrowLeft size={16} class="flip-rtl" /> {t('import.back')}</a>
    <h1>{t('import.title')}</h1>
    {#if stage === 'review' && source}
      <span class="source bidi">{source.name}</span>
      <span class="grow"></span>
      <button class="btn ghost" onclick={restart}>{t('import.restart')}</button>
    {/if}
  </header>

  {#if stage !== 'review'}
    <div class="start">
      <section class="card">
        <h2>{t('import.step1')}</h2>
        <p>{t('import.step1Text')}</p>
        {#if coded.length}
          <label class="check"><input type="checkbox" bind:checked={withObjectives} /> {t('import.withObjectives', { n: coded.length })}</label>
        {/if}
        <div class="row">
          <button class="btn primary" onclick={copyPrompt}><Copy size={16} /> {t('import.copy')}</button>
          <button class="btn ghost" onclick={() => (showPrompt = !showPrompt)} aria-expanded={showPrompt}>{t('import.showPrompt')}</button>
        </div>
        {#if showPrompt}
          <textarea class="input prompt" readonly rows="14" value={prompt} onfocus={(e) => e.currentTarget.select()} aria-label={t('import.showPrompt')}></textarea>
        {/if}
      </section>

      <section class="card">
        <h2>{t('import.step2')}</h2>
        {#if targetBank}<p class="target">{t('import.target', { bank: targetBank.name })}</p>{/if}
        <p>{t('import.step2Text')}</p>
        <div
          class="drop"
          class:dragging
          role="region"
          aria-label={t('import.drop')}
          ondragover={(e) => {
            e.preventDefault();
            dragging = true;
          }}
          ondragleave={() => (dragging = false)}
          ondrop={onDrop}
        >
          <FileUp size={28} aria-hidden="true" />
          <button class="btn primary" onclick={choose} disabled={stage === 'loading'}>{t('import.choose')}</button>
          <span class="muted">{t('import.drop')}</span>
        </div>
        <label class="paste">
          <span>{t('import.paste')}</span>
          <textarea class="input" rows="5" bind:value={pasted} placeholder={t('import.pastePlaceholder')}></textarea>
        </label>
        <div class="row">
          <button class="btn" disabled={!pasted.trim() || stage === 'loading'} onclick={() => load(sourceFromText(pasted, t('import.pasted')))}>{t('import.read')}</button>
        </div>
        {#if stage === 'loading'}
          <p class="muted" aria-live="polite">{progress ? t('import.reading', progress) : t('import.checking')}</p>
        {/if}
        {#if problem}
          <p class="problem" role="alert"><CircleAlert size={16} aria-hidden="true" /> {problem}</p>
        {/if}
      </section>
    </div>
  {:else if file}
    <div class="notes">
      <p class="muted">{t('import.reviewNote')}</p>
      {#if file.unknownFormat}<p class="warn"><TriangleAlert size={16} aria-hidden="true" /> {t('import.unknownFormat', { format: file.unknownFormat })}</p>{/if}
      {#if file.repairCount}<p class="warn"><TriangleAlert size={16} aria-hidden="true" /> {t('import.repaired', { n: file.repairCount, list: file.repaired.slice(0, 8).join(' ') })}</p>{/if}
      {#if failedImages.length}<p class="warn"><TriangleAlert size={16} aria-hidden="true" /> {t('import.imagesFailed', { list: failedImages.join(', ') })}</p>{/if}
    </div>

    <div class="settings">
      <label class="field">
        <span>{t('import.bank')}</span>
        <select class="select" bind:value={bankChoice}>
          {#if fileBanks.length}<option value={FROM_FILE}>{t('import.bankFromFile', { n: fileBanks.length })}</option>{/if}
          {#each banks as b (b.id)}<option value={b.id}>{b.name}</option>{/each}
          <option value="">{t('import.newBankOption')}</option>
        </select>
      </label>
      {#if bankChoice === '' || (perQuestion && needsDefault)}
        <label class="field">
          <span>{perQuestion ? t('import.bankForOthers') : t('import.newBankName')}</span>
          <input class="input" bind:value={newBankName} />
        </label>
      {/if}
      <label class="check exam-check"><input type="checkbox" bind:checked={makeExam} /> {t('import.exam')}</label>
      {#if makeExam}
        <label class="field grow-field">
          <span>{t('import.examTitle')}</span>
          <input class="input" bind:value={examTitle} />
        </label>
        <label class="field small">
          <span>{t('import.duration')}</span>
          <input class="input" type="number" min="1" max="600" bind:value={examDuration} />
        </label>
      {/if}
    </div>

    <div class="bar">
      <div class="filters" role="tablist" aria-label={t('bank.filters')}>
        {#each [['all', 'import.filter.all'], ['errors', 'import.filter.errors'], ['warnings', 'import.filter.warnings'], ['duplicates', 'import.filter.duplicates'], ['images', 'import.filter.images']] as const as [key, label] (key)}
          {#if key === 'all' || counts[key] > 0}
            <button role="tab" aria-selected={filter === key} class="chip" class:on={filter === key} onclick={() => (filter = key)}>{t(label)} <span class="tabular">{counts[key]}</span></button>
          {/if}
        {/each}
      </div>
      <span class="grow"></span>
      {#if missingNames.length}
        <button class="btn" onclick={addImages}><ImagePlus size={16} /> {t('import.addImages')}</button>
      {/if}
      <span class="muted tabular">{t('import.summary', { total: rows.length, ok: nIncluded })}</span>
    </div>

    <div class="cols">
      <section class="list">
        <VirtualList items={visible} rowHeight={56} key={(v) => String(v.i)} selectedIndex={visible.findIndex((v) => v.i === selected)} label={t('import.title')}>
          {#snippet row(v)}
            {@const r = v.r}
            <div class="item" class:selected={v.i === selected} class:off={!included(v.i)}>
              <input type="checkbox" aria-label={t('import.include')} checked={included(v.i)} disabled={!r.item.question} onchange={(e) => overrides.set(v.i, e.currentTarget.checked)} />
              <button class="pick" onclick={() => (selected = v.i)} aria-current={v.i === selected}>
                <span class="num tabular">{r.item.index}</span>
                <span class="text bidi">{snippetOf(r)}</span>
                <span class="meta">
                  {#if perQuestion && r.item.bank}<span class="bidi">{r.item.bank}</span>{/if}
                  {#if r.item.type}<span>{t(`type.${r.item.type}`)}</span>{/if}
                  {#if r.item.question}<span class="tabular">{t('bank.points', { n: r.item.question.points })}</span>{/if}
                </span>
                <span class="status" aria-hidden="true">
                  {#if isError(r)}<CircleAlert size={16} class="err" />{:else if isDup(r)}<CopyX size={16} class="dup" />{:else if hasWarning(r) || missing(r)}<TriangleAlert size={16} class="wrn" />{:else}<CircleCheck size={16} class="ok" />{/if}
                </span>
              </button>
            </div>
          {/snippet}
        </VirtualList>
      </section>

      <aside class="preview" aria-live="polite">
        {#if current}
          <div class="preview-head">
            <h2>{t('import.question', { n: current.item.index })}</h2>
            {#if current.item.question}
              <label class="check"><input type="checkbox" checked={included(selected)} onchange={(e) => overrides.set(selected, e.currentTarget.checked)} /> {t('import.include')}</label>
            {/if}
          </div>
          {#if !current.item.question}<p class="problem">{t('import.notImportable')}</p>{/if}
          {#if current.item.issues.length}
            <ul class="issues">
              {#each current.item.issues as issue, k (k)}
                <li class={issue.level === 'error' || issue.code === 'formula' ? 'error' : issue.code.startsWith('duplicate') ? 'dup' : 'warning'}>
                  <span class="bidi">{issueText(issue)}</span>
                </li>
              {/each}
            </ul>
          {/if}
          {#each current.item.missingImages as name (name)}
            <button class="btn" onclick={() => addImageFor(name)}><ImagePlus size={16} /> {t('import.addImageFor', { name })}</button>
          {/each}
          {#if current.item.question}
            <QuestionPreview question={{ ...current.item.question, id: 'preview' }} {objectives} />
          {/if}
        {:else}
          <p class="muted">{t('import.selectHint')}</p>
        {/if}
      </aside>
    </div>

    <footer class="foot">
      <button class="btn primary" disabled={!canImport} onclick={runImport}>
        {busy ? t('import.importing') : makeExam ? t('import.goExam', { n: nIncluded }) : t('import.go', { n: nIncluded })}
      </button>
    </footer>
  {/if}
</div>

<style>
  .import {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-height: calc(100vh - 57px - 2 * var(--space-5));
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
  .source {
    color: var(--text-muted);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 40ch;
  }
  .grow {
    flex: 1;
  }
  a.btn {
    text-decoration: none;
  }
  .start {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    gap: var(--space-4);
    align-items: start;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }
  .card h2,
  .preview h2 {
    font-size: var(--text-lg);
  }
  .row {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .prompt {
    font-family: var(--font-mono, monospace);
    font-size: var(--text-xs);
    resize: vertical;
    direction: ltr;
  }
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-5);
    border: 2px dashed var(--border);
    border-radius: var(--radius-md);
    color: var(--text-muted);
  }
  .drop.dragging {
    border-color: var(--primary);
    background: var(--surface-raised);
  }
  .paste {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .paste textarea {
    font-weight: 400;
    resize: vertical;
  }
  .muted {
    color: var(--text-muted);
  }
  .target {
    font-weight: 600;
  }
  .problem,
  .warn {
    display: flex;
    gap: var(--space-2);
    align-items: flex-start;
  }
  .problem {
    color: var(--danger);
  }
  .warn {
    color: var(--warning-fg, var(--text));
  }
  .notes {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm);
  }
  .settings {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    align-items: flex-end;
    padding: var(--space-3);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm);
    min-width: 200px;
  }
  .field.small {
    min-width: 0;
    width: 110px;
  }
  .grow-field {
    flex: 1;
  }
  .exam-check {
    align-self: center;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  .filters {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .chip {
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    border-radius: 999px;
    padding: 2px var(--space-3);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .chip.on {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-fg);
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 420px);
    gap: var(--space-4);
    flex: 1;
    min-height: 360px;
    height: 56vh;
  }
  .list {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 56px;
    padding-inline: var(--space-3);
    border-bottom: 1px solid var(--border);
  }
  .item.selected {
    background: var(--surface-raised);
    box-shadow: inset 3px 0 0 var(--primary);
  }
  :global([dir='rtl']) .item.selected {
    box-shadow: inset -3px 0 0 var(--primary);
  }
  .item.off .text {
    color: var(--text-muted);
  }
  .pick {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: 2.5em minmax(0, 1fr) auto 20px;
    align-items: center;
    gap: var(--space-2);
    background: none;
    border: 0;
    padding: 0;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    height: 100%;
  }
  .num {
    color: var(--text-muted);
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    gap: var(--space-2);
    color: var(--text-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
  }
  .status :global(.err) {
    color: var(--danger);
  }
  .status :global(.wrn) {
    color: var(--warning);
  }
  .status :global(.dup) {
    color: var(--text-muted);
  }
  .status :global(.ok) {
    color: var(--success);
  }
  .preview {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    align-items: flex-start;
  }
  .preview-head {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    justify-content: space-between;
    width: 100%;
    flex-wrap: wrap;
  }
  .issues {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm);
    width: 100%;
  }
  .issues li {
    padding: var(--space-1) var(--space-2);
    border-inline-start: 3px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
  }
  .issues li.error {
    border-color: var(--danger);
  }
  .issues li.warning {
    border-color: var(--warning);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    position: sticky;
    bottom: 0;
    padding-block: var(--space-2);
    background: var(--bg);
  }
  @media (max-width: 900px) {
    .cols {
      grid-template-columns: 1fr;
      height: auto;
    }
    .list {
      height: 50vh;
    }
  }
</style>
