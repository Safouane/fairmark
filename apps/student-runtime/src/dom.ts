type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown>;

/**
 * Minimal element builder (no framework: the runtime must stay small and ES2017-only).
 * `text` sets textContent; `html` sets innerHTML and is used only for teacher-authored,
 * pre-rendered question content, never for anything a student types.
 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') el.textContent = String(v);
      else if (k === 'html') el.innerHTML = String(v);
      else if (k === 'class') el.className = String(v);
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') (el as unknown as Record<string, unknown>)[k] = v;
      else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  return el;
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}
