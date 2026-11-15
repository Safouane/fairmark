<script lang="ts">
  import { LANG_LABELS, LANGS } from '@fairmark/core/i18n';
  import HardDriveDownload from '@lucide/svelte/icons/hard-drive-download';
  import Card from '#lib/components/Card.svelte';
  import AiSettings from '#lib/components/AiSettings.svelte';
  import V1Import from '#lib/components/V1Import.svelte';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t, type ThemePref } from '#lib/prefs.svelte.ts';

  const THEMES: ThemePref[] = ['system', 'light', 'dark'];
  let backupMessage = $state<string | null>(null);
  let backupError = $state<string | null>(null);

  async function backupNow() {
    backupMessage = backupError = null;
    try {
      const path = await app.backupNow();
      if (path) backupMessage = t('settings.backupDone', { path });
    } catch (err) {
      backupError = err instanceof Error ? err.message : String(err);
    }
  }
</script>

<svelte:head>
  <title>{t('settings.title')} · Fairmark</title>
</svelte:head>

<div class="page">
  <h1>{t('settings.title')}</h1>

  <div class="grid">
    <Card title={t('settings.language')}>
      <div class="segmented" role="radiogroup" aria-label={t('settings.language')}>
        {#each LANGS as lang (lang)}
          <label class:on={prefs.lang === lang} lang={lang}>
            <input type="radio" name="lang" value={lang} checked={prefs.lang === lang} onchange={() => prefs.setLang(lang)} />
            {LANG_LABELS[lang]}
          </label>
        {/each}
      </div>
    </Card>

    <Card title={t('settings.theme')}>
      <div class="segmented" role="radiogroup" aria-label={t('settings.theme')}>
        {#each THEMES as theme (theme)}
          <label class:on={prefs.theme === theme}>
            <input type="radio" name="theme" value={theme} checked={prefs.theme === theme} onchange={() => prefs.setTheme(theme)} />
            {t(`settings.theme.${theme}` as const)}
          </label>
        {/each}
      </div>
    </Card>

    <Card title={t('settings.data')} wide>
      {#if app.info}
        <dl>
          <dt>{t('settings.dataDir')}</dt>
          <dd><code dir="ltr">{app.info.dataDir}</code></dd>
        </dl>
        <div>
          <button class="btn" onclick={backupNow}><HardDriveDownload size={16} aria-hidden="true" /> {t('settings.backupNow')}</button>
        </div>
        {#if backupMessage}<p class="ok" role="status">{backupMessage}</p>{/if}
        {#if backupError}<p class="bad" role="alert">{backupError}</p>{/if}
      {:else}
        <p class="muted">{t('record.desktopOnly')}</p>
      {/if}
    </Card>

    <Card title={t('settings.ai')} wide>
      <AiSettings />
    </Card>

    <Card title={t('v1.title')} wide>
      <V1Import />
    </Card>

    <Card title={t('settings.about')}>
      <p>Fairmark · {t('app.tagline')}</p>
      {#if app.info}<p class="muted">{t('settings.version', { v: app.info.version })}</p>{/if}
    </Card>
  </div>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  h1 {
    font-size: var(--text-xl);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: var(--space-4);
  }
  .segmented {
    display: inline-flex;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    overflow: hidden;
    align-self: flex-start;
  }
  .segmented label {
    padding: 6px var(--space-4);
    cursor: pointer;
    color: var(--text-muted);
  }
  .segmented label + label {
    border-inline-start: 1px solid var(--border-strong);
  }
  .segmented label.on {
    background: var(--primary);
    color: var(--primary-fg);
    font-weight: 600;
  }
  .segmented label:focus-within {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
  }
  .segmented input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  dl {
    margin: 0;
    display: grid;
    gap: var(--space-1);
  }
  dt {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .btn {
    background: var(--primary);
    color: var(--primary-fg);
    border: 0;
    border-radius: var(--radius-sm);
    padding: 7px var(--space-4);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }
  .btn:hover {
    background: var(--primary-hover);
  }
  .ok {
    color: var(--success);
    overflow-wrap: anywhere;
  }
  .bad {
    color: var(--danger);
  }
  .muted {
    color: var(--text-muted);
  }
</style>
