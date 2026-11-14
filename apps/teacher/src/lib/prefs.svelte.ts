import { DEFAULT_LANG, dirOf, translate, type MessageKey } from '@fairmark/core/i18n';
import type { Lang } from '@fairmark/core/schema';

export type ThemePref = 'system' | 'light' | 'dark';

const KEY = 'fairmark.prefs';

function load(): { lang: Lang; theme: ThemePref } {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<{ lang: Lang; theme: ThemePref }>;
    return {
      lang: p.lang === 'fr' || p.lang === 'en' || p.lang === 'ar' ? p.lang : DEFAULT_LANG,
      theme: p.theme === 'light' || p.theme === 'dark' ? p.theme : 'system',
    };
  } catch {
    return { lang: DEFAULT_LANG, theme: 'system' };
  }
}

/** Per-machine UI preferences (language, theme). Domain data never lives here. */
class Prefs {
  lang = $state<Lang>(DEFAULT_LANG);
  theme = $state<ThemePref>('system');
  dir = $derived(dirOf(this.lang));

  constructor() {
    const p = load();
    this.lang = p.lang;
    this.theme = p.theme;
  }

  setLang(lang: Lang) {
    this.lang = lang;
    this.persist();
  }

  setTheme(theme: ThemePref) {
    this.theme = theme;
    this.persist();
  }

  /** Mirrors the preferences onto <html> so tokens.css and RTL layout react. */
  apply() {
    const root = document.documentElement;
    root.lang = this.lang;
    root.dir = this.dir;
    if (this.theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = this.theme;
  }

  private persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ lang: this.lang, theme: this.theme }));
    } catch {
      /* storage unavailable: preferences last for this session only */
    }
  }
}

export const prefs = new Prefs();

export const t = (key: MessageKey, vars?: Record<string, string | number>): string => translate(prefs.lang, key, vars);
