import { prefs } from './prefs.svelte.ts';

export type SortDir = 'asc' | 'desc';
export type SortValue = string | number | boolean | null | undefined | Date;

const collators = new Map<string, Intl.Collator>();
const collator = (lang: string) => {
  let c = collators.get(lang);
  if (!c) collators.set(lang, (c = new Intl.Collator(lang === 'ar' ? 'ar' : lang, { numeric: true, sensitivity: 'base' })));
  return c;
};

/**
 * Compares two cell values: numbers numerically, text with the interface language's rules
 * (accents and case ignored, "Q10" after "Q9", Arabic and French names ordered properly),
 * dates chronologically. Empty values always go last, whatever the direction.
 */
export function compareValues(a: SortValue, b: SortValue, lang = prefs.lang): number {
  const ea = a === null || a === undefined || a === '' || (typeof a === 'number' && Number.isNaN(a));
  const eb = b === null || b === undefined || b === '' || (typeof b === 'number' && Number.isNaN(b));
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (a instanceof Date || b instanceof Date) return +new Date(a as Date) - +new Date(b as Date);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return collator(lang).compare(String(a), String(b));
}

const storageKey = (id: string) => `fairmark.sort.${id}`;

/**
 * Sort state of one table or list. Clicking a column sorts by it (ascending), clicking it again
 * reverses, a third click returns to the list's natural order. The choice is remembered on this
 * PC (per table) when an id is given.
 */
export class TableSort<K extends string> {
  key = $state<K | null>(null);
  dir = $state<SortDir>('asc');
  readonly #id: string | null;

  constructor(id: string | null = null, initial?: { key: K; dir?: SortDir }) {
    this.#id = id;
    let saved: { key: K | null; dir: SortDir } | null = null;
    if (id) {
      try {
        saved = JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null');
      } catch {
        saved = null;
      }
    }
    if (saved) {
      this.key = saved.key;
      this.dir = saved.dir === 'desc' ? 'desc' : 'asc';
    } else if (initial) {
      this.key = initial.key;
      this.dir = initial.dir ?? 'asc';
    }
  }

  toggle(key: K) {
    if (this.key !== key) {
      this.key = key;
      this.dir = 'asc';
    } else if (this.dir === 'asc') this.dir = 'desc';
    else this.key = null;
    this.#save();
  }

  set(key: K | null, dir: SortDir = 'asc') {
    this.key = key;
    this.dir = dir;
    this.#save();
  }

  #save() {
    if (!this.#id) return;
    try {
      localStorage.setItem(storageKey(this.#id), JSON.stringify({ key: this.key, dir: this.dir }));
    } catch {
      /* private mode or blocked storage: the sort simply is not remembered */
    }
  }

  /** aria-sort value for a column header. */
  aria(key: K): 'ascending' | 'descending' | 'none' {
    return this.key === key ? (this.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  /** A sorted copy (stable: equal values keep the natural order). */
  apply<T>(rows: readonly T[], get: Record<K, (row: T) => SortValue>): T[] {
    const key = this.key;
    if (!key || !get[key]) return [...rows];
    const g = get[key];
    const sign = this.dir === 'asc' ? 1 : -1;
    return rows
      .map((row, i) => ({ row, i, v: g(row) }))
      .sort((x, y) => {
        const c = compareValues(x.v, y.v);
        const empty = x.v === null || x.v === undefined || x.v === '' || y.v === null || y.v === undefined || y.v === '';
        return (empty ? c : c * sign) || x.i - y.i;
      })
      .map((x) => x.row);
  }
}
