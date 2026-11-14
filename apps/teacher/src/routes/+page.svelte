<script lang="ts">
  import Card from '#lib/components/Card.svelte';
  import RecordCard from '#lib/components/RecordCard.svelte';
  import { prefs, t } from '#lib/prefs.svelte.ts';

  const today = $derived(
    new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()),
  );
</script>

<svelte:head>
  <title>{t('today.title')} · Fairmark</title>
</svelte:head>

<div class="page">
  <header>
    <h1>{t('today.title')}</h1>
    <p class="date">{today}</p>
  </header>

  <div class="grid">
    <Card title={t('today.sessions')}>
      <p class="empty">{t('today.empty.sessions')}</p>
    </Card>
    <Card title={t('today.grading')}>
      <p class="empty">{t('today.grading.empty')}</p>
    </Card>
    <Card title={t('today.coverage')}>
      <p class="empty">{t('today.coverage.empty')}</p>
    </Card>
    <RecordCard />
  </div>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  header {
    display: flex;
    align-items: baseline;
    gap: var(--space-4);
    flex-wrap: wrap;
  }
  h1 {
    font-size: var(--text-xl);
  }
  .date {
    color: var(--text-muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: var(--space-4);
  }
  .empty {
    color: var(--text-muted);
  }
</style>
