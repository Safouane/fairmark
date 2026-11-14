import { MESSAGES, type MessageKey } from '@fairmark/core/i18n';
import { t } from './prefs.svelte.ts';

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
  action?: { label: string; run: () => void | Promise<void> };
}

/** Transient messages; destructive actions offer Undo here instead of a confirmation dialog. */
class Toasts {
  items = $state<Toast[]>([]);
  #next = 1;

  show(message: string, opts: { tone?: Toast['tone']; action?: Toast['action']; ms?: number } = {}) {
    const id = this.#next++;
    this.items = [...this.items, { id, message, tone: opts.tone ?? 'info', ...(opts.action ? { action: opts.action } : {}) }];
    setTimeout(() => this.dismiss(id), opts.ms ?? (opts.action ? 10_000 : 4_000));
  }

  dismiss(id: number) {
    this.items = this.items.filter((t) => t.id !== id);
  }
}

export const toasts = new Toasts();

/** User-facing text for an error: translated when the error carries an i18n key (RepoError). */
export const errorMessage = (err: unknown): string => {
  const key = (err as { key?: unknown } | null)?.key;
  if (typeof key === 'string' && key in MESSAGES.fr) return t(key as MessageKey);
  return err instanceof Error ? err.message : String(err);
};
