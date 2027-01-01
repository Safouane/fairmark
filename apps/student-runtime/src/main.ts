import 'katex/dist/katex.min.css';
import './style.css';
import {
  gradeSubmission,
  sealSubmission,
  seededShuffle,
  SUBMISSION_FORMAT,
  toTwenty,
  type ExamPackage,
  type ExamSnapshot,
  type PackageItem,
  type RosterEntry,
  type Submission,
} from '@fairmark/core/runtime';
import { clear, h } from './dom';
import { setLang, t } from './i18n';
import { cleanupOtherExams, loadSession, saveSession, sessionKey, sessionsForVersion, storageAvailable, type Session, type SessionEvent } from './storage';

let pkg: ExamPackage;
let root: HTMLElement;
let session: Session | null = null;
let key = '';
let order: PackageItem[] = [];
let timer: number | undefined;
let lastSaved: Date | null = null;
let saveTimer: number | undefined;
let savedName: string | null = null;

// ── Boot ──────────────────────────────────────────────────────────────────────

function readPackage(): ExamPackage | 'template' | 'invalid' {
  const el = document.getElementById('exam-package');
  const raw = el && el.textContent ? el.textContent.trim() : '';
  // The unexported template still holds its placeholder (the teacher app replaces the whole tag).
  if (raw.slice(0, 2) === '__') return 'template';
  try {
    const p = JSON.parse(raw) as ExamPackage;
    return p && p.format === 'examforger.package/1' && p.items && p.items.length ? p : 'invalid';
  } catch (e) {
    return 'invalid';
  }
}

function boot(): void {
  root = document.getElementById('app')!;
  const p = readPackage();
  if (p === 'template' || p === 'invalid') {
    root.appendChild(h('main', { class: 'card notice' }, h('p', { text: t(p) })));
    return;
  }
  pkg = p;
  setLang(pkg.lang);
  document.documentElement.lang = pkg.lang;
  document.documentElement.dir = pkg.lang === 'ar' ? 'rtl' : 'ltr';
  document.title = pkg.title;
  cleanupOtherExams(pkg.examVersionId);
  showWelcome();
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const byId = (id: string): RosterEntry | undefined => pkg.roster.filter((r) => r.id === id)[0];
const names = (ids: string[]) => ids.map((id) => (byId(id) ? byId(id)!.label : id)).join(' & ');
const totalPoints = () => pkg.items.reduce((s, i) => s + i.points, 0);
const elapsedS = () => (session ? Math.max(0, Math.floor((Date.now() - session.startedMs) / 1000)) : 0);
const remainingS = () => pkg.durationMin * 60 - elapsedS();
const studentsKey = () => (session ? session.students.join('+') : '');

function fmtClock(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
}

function persist(): void {
  if (!session) return;
  if (saveSession(key, session)) lastSaved = new Date();
  updateStatus();
}

function schedulePersist(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(persist, 250);
}

function logEvent(kind: SessionEvent['kind']): void {
  if (!session || session.submittedAt) return;
  session.events.push({ t: elapsedS(), kind });
  if (session.events.length > 5000) session.events.shift();
  schedulePersist();
}

function isAnswered(item: PackageItem, a: unknown): boolean {
  if (a === undefined || a === null) return false;
  if (typeof a === 'string') return a.trim() !== '';
  if (Array.isArray(a)) return a.length > 0;
  if (typeof a === 'object') {
    const o = a as Record<string, unknown>;
    return Object.keys(o).some((k) => typeof o[k] === 'string' && (o[k] as string).trim() !== '');
  }
  return false;
}

function setAnswer(pos: number, value: unknown): void {
  if (!session || session.submittedAt) return;
  session.answers[String(pos)] = value;
  schedulePersist();
  refreshNav();
}

// ── Welcome / identity ────────────────────────────────────────────────────────

function showWelcome(): void {
  stopTimer();
  clear(root);
  const card = h('main', { class: 'card welcome' });
  card.appendChild(h('h1', { text: pkg.title }));
  card.appendChild(
    h(
      'p',
      { class: 'meta' },
      pkg.className ? pkg.className + ' · ' : '',
      t('duration', { n: pkg.durationMin }),
      ' · ',
      t('summary', { n: pkg.items.length, p: totalPoints() }),
    ),
  );
  if (!storageAvailable()) card.appendChild(h('p', { class: 'warn', role: 'alert', text: t('storageOff') }));

  // Unfinished sessions can be resumed; finished ones reopen the "save again" screen.
  const open = sessionsForVersion(pkg.examVersionId);
  if (open.length) {
    const box = h('section', { class: 'resume' }, h('h2', { text: t('resumeTitle') }));
    for (const s of open.slice(0, 5)) {
      const label = names(s.session.students);
      box.appendChild(
        h(
          'div',
          { class: 'resume-row' },
          h('span', { text: label }),
          h('button', {
            class: 'btn',
            type: 'button',
            text: t('resume'),
            onclick: () =>
              confirmBox(t('resumeConfirm', { name: label }), t('confirmYes'), t('confirmNo'), () => {
                key = s.key;
                session = s.session;
                startExam(true);
              }),
          }),
        ),
      );
    }
    card.appendChild(box);
  }

  const filter = h('input', { class: 'input', type: 'search', placeholder: t('search'), 'aria-label': t('search') });
  const select = h('select', { class: 'input', size: 8, id: 'student', 'aria-label': t('pick') });
  const start = h('button', { class: 'btn primary big', type: 'button', text: t('start'), disabled: true });
  const syncStart = () => {
    start.disabled = !select.value;
  };
  const fill = () => {
    const q = filter.value.trim().toLowerCase();
    clear(select);
    for (const r of pkg.roster) {
      if (q && r.label.toLowerCase().indexOf(q) < 0) continue;
      select.appendChild(h('option', { value: r.id, text: (r.order != null ? r.order + '. ' : '') + r.label + (pkg.className ? '' : ' (' + r.className + ')') }));
    }
    if (select.options.length === 1) select.selectedIndex = 0;
    syncStart();
  };
  filter.oninput = fill;
  select.onchange = syncStart;
  fill();

  let partner: HTMLSelectElement | null = null;
  if (pkg.settings.pairMode) {
    partner = h('select', { class: 'input', id: 'partner' }, h('option', { value: '', text: t('none') }));
    for (const r of pkg.roster) partner.appendChild(h('option', { value: r.id, text: r.label }));
  }
  const device = h('input', { class: 'input', id: 'device', maxlength: 40, placeholder: 'PC-07' });
  start.onclick = () => {
    if (!select.value) return;
    const ids = [select.value];
    if (partner && partner.value && partner.value !== select.value) ids.push(partner.value);
    confirmBox(t('confirm', { name: names(ids) }), t('confirmYes'), t('confirmNo'), () => begin(ids, device.value.trim()));
  };

  card.appendChild(h('label', { class: 'field', for: 'student' }, h('span', { text: t('pick') })));
  card.appendChild(filter);
  card.appendChild(select);
  if (partner) card.appendChild(h('label', { class: 'field' }, h('span', { text: t('partner') }), partner));
  card.appendChild(h('label', { class: 'field' }, h('span', { text: t('device') }), device));
  card.appendChild(start);
  root.appendChild(card);
  filter.focus();
}

function begin(students: string[], device: string): void {
  key = sessionKey(pkg.examVersionId, students);
  const existing = loadSession(key);
  if (existing) {
    session = existing;
    startExam(true);
    return;
  }
  const now = new Date();
  session = { examVersionId: pkg.examVersionId, students, startedAt: now.toISOString(), startedMs: now.getTime(), answers: {}, flags: [], events: [], index: 0, device, submittedAt: null };
  persist();
  startExam(false);
}

// ── Exam ──────────────────────────────────────────────────────────────────────

function startExam(resumed: boolean): void {
  if (!session) return;
  order = pkg.settings.shuffleItems ? seededShuffle(pkg.items, pkg.examVersionId + ':' + studentsKey() + ':items') : pkg.items.slice();
  if (session.submittedAt) {
    showDone(false);
    return;
  }
  if (resumed) logEvent('resume');
  if (remainingS() <= 0) {
    finishNow(true);
    return;
  }
  renderExam();
  startTimer();
}

let statusEl: HTMLElement;
let clockEl: HTMLElement;
let navEl: HTMLElement;
let bodyEl: HTMLElement;

function renderExam(): void {
  clear(root);
  clockEl = h('span', { class: 'clock', 'aria-label': t('timeLeft') });
  statusEl = h('span', { class: 'status', 'aria-live': 'polite' });
  const header = h(
    'header',
    { class: 'top' },
    h('div', { class: 'who' }, h('strong', { text: pkg.title }), h('span', { text: names(session!.students) })),
    h('div', { class: 'right' }, statusEl, h('span', { class: 'clock-box' }, h('span', { class: 'clock-label', text: t('timeLeft') }), clockEl)),
  );
  navEl = h('nav', { class: 'nav', 'aria-label': t('question', { n: '', total: order.length }) });
  bodyEl = h('main', { class: 'body' });
  root.appendChild(header);
  root.appendChild(navEl);
  root.appendChild(bodyEl);
  renderNav();
  renderBody();
  tick();
  updateStatus();
}

function renderNav(): void {
  clear(navEl);
  order.forEach((item, i) => {
    const b = h('button', {
      type: 'button',
      class: 'nav-btn',
      text: String(i + 1),
      onclick: () => {
        session!.index = i;
        schedulePersist();
        if (pkg.settings.view === 'scroll') {
          const target = document.getElementById('q-' + item.pos);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          refreshNav();
        } else renderBody();
      },
    });
    b.setAttribute('data-pos', String(item.pos));
    navEl.appendChild(b);
  });
  navEl.appendChild(h('button', { type: 'button', class: 'btn finish-btn', text: t('finish'), onclick: askFinish }));
  refreshNav();
}

function refreshNav(): void {
  if (!navEl || !session) return;
  const buttons = navEl.querySelectorAll('.nav-btn');
  for (let i = 0; i < buttons.length; i++) {
    const b = buttons[i] as HTMLElement;
    const item = order[i]!;
    const answered = isAnswered(item, session.answers[String(item.pos)]);
    const flagged = session.flags.indexOf(item.pos) >= 0;
    b.className = 'nav-btn' + (answered ? ' answered' : '') + (flagged ? ' flagged' : '') + (pkg.settings.view !== 'scroll' && i === session.index ? ' current' : '');
    b.setAttribute('aria-label', t('question', { n: i + 1, total: order.length }) + (answered ? ', ' + t('answered') : '') + (flagged ? ', ' + t('flagged') : ''));
  }
}

function renderBody(): void {
  clear(bodyEl);
  if (!session) return;
  if (pkg.settings.view === 'scroll') {
    order.forEach((item, i) => bodyEl.appendChild(renderItem(item, i)));
  } else {
    const i = Math.min(Math.max(session.index, 0), order.length - 1);
    bodyEl.appendChild(renderItem(order[i]!, i));
    const prev = h('button', { class: 'btn', type: 'button', text: t('prev'), disabled: i === 0, onclick: () => go(i - 1) });
    const next = i < order.length - 1 ? h('button', { class: 'btn primary', type: 'button', text: t('next'), onclick: () => go(i + 1) }) : h('button', { class: 'btn primary', type: 'button', text: t('finish'), onclick: askFinish });
    bodyEl.appendChild(h('div', { class: 'pager' }, prev, next));
  }
  refreshNav();
}

function go(i: number): void {
  if (!session) return;
  session.index = i;
  schedulePersist();
  renderBody();
  window.scrollTo(0, 0);
}

function renderItem(item: PackageItem, i: number): HTMLElement {
  const pos = item.pos;
  const seed = pkg.examVersionId + ':' + studentsKey() + ':' + pos;
  const answer = session!.answers[String(pos)];
  const flagged = session!.flags.indexOf(pos) >= 0;
  const flagBtn = h('button', {
    type: 'button',
    class: 'btn ghost flag' + (flagged ? ' on' : ''),
    text: flagged ? t('unflag') : t('flag'),
    onclick: () => {
      const f = session!.flags;
      const at = f.indexOf(pos);
      if (at >= 0) f.splice(at, 1);
      else f.push(pos);
      schedulePersist();
      flagBtn.className = 'btn ghost flag' + (at >= 0 ? '' : ' on');
      flagBtn.textContent = at >= 0 ? t('flag') : t('unflag');
      refreshNav();
    },
  });
  const card = h(
    'section',
    { class: 'q card', id: 'q-' + pos },
    h('header', { class: 'q-head' }, h('span', { class: 'q-num', text: t('question', { n: i + 1, total: order.length }) }), h('span', { class: 'q-pts', text: t('points', { n: item.points }) }), flagBtn),
  );
  const stem = h('div', { class: 'stem', html: item.stemHtml });
  card.appendChild(stem);

  switch (item.type) {
    case 'MCQ_SINGLE':
    case 'TRUE_FALSE':
    case 'MCQ_MULTI': {
      const multi = item.type === 'MCQ_MULTI';
      const opts = item.type === 'TRUE_FALSE' || !pkg.settings.shuffleOptions ? (item.options || []).slice() : seededShuffle(item.options || [], seed);
      const list = h('div', { class: 'options', role: multi ? 'group' : 'radiogroup' });
      const selected = multi ? (Array.isArray(answer) ? (answer as string[]).slice() : []) : typeof answer === 'string' ? answer : '';
      for (const o of opts) {
        const input = h('input', { type: multi ? 'checkbox' : 'radio', name: 'q' + pos, value: o.id, checked: multi ? (selected as string[]).indexOf(o.id) >= 0 : selected === o.id });
        input.onchange = () => {
          if (multi) {
            const boxes = list.querySelectorAll('input:checked');
            const ids: string[] = [];
            for (let k = 0; k < boxes.length; k++) ids.push((boxes[k] as HTMLInputElement).value);
            setAnswer(pos, ids);
          } else setAnswer(pos, o.id);
        };
        list.appendChild(h('label', { class: 'option' }, input, h('span', { class: 'option-text', html: o.html })));
      }
      card.appendChild(list);
      break;
    }
    case 'MATCHING': {
      const current = answer && typeof answer === 'object' && !Array.isArray(answer) ? (answer as Record<string, string>) : {};
      const rights = seededShuffle(item.right || [], seed + ':right');
      const table = h('div', { class: 'matching' });
      for (const l of item.left || []) {
        const sel = h('select', { class: 'input', 'aria-label': htmlText(l.html) });
        sel.appendChild(h('option', { value: '', text: t('choose') }));
        for (const r of rights) {
          const opt = h('option', { value: r.id, selected: current[l.id] === r.id });
          opt.textContent = htmlText(r.html);
          sel.appendChild(opt);
        }
        sel.onchange = () => {
          const next: Record<string, string> = {};
          const all = table.querySelectorAll('select');
          for (let k = 0; k < all.length; k++) {
            const s = all[k] as HTMLSelectElement;
            if (s.value) next[s.getAttribute('data-left')!] = s.value;
          }
          setAnswer(pos, next);
        };
        sel.setAttribute('data-left', l.id);
        table.appendChild(h('div', { class: 'match-row' }, h('div', { class: 'match-left', html: l.html }), h('span', { class: 'arrow', 'aria-hidden': 'true', text: '→' }), sel));
      }
      card.appendChild(table);
      break;
    }
    case 'BLANKS': {
      const current = answer && typeof answer === 'object' && !Array.isArray(answer) ? (answer as Record<string, string>) : {};
      const collect = () => {
        const next: Record<string, string> = {};
        const fields = stem.querySelectorAll('[data-blank]');
        for (let k = 0; k < fields.length; k++) {
          const f = fields[k] as HTMLInputElement | HTMLSelectElement;
          if (f.value.trim()) next[f.getAttribute('data-blank')!] = f.value;
        }
        setAnswer(pos, next);
      };
      const blanks = stem.querySelectorAll('x-blank');
      for (let k = 0; k < blanks.length; k++) {
        const b = blanks[k]!;
        const id = b.getAttribute('data-id') || '';
        let field: HTMLInputElement | HTMLSelectElement;
        if (item.wordbank) {
          field = h('select', { class: 'blank-field', 'aria-label': '#' + (k + 1) });
          field.appendChild(h('option', { value: '', text: '…' }));
          for (const w of item.wordbank) field.appendChild(h('option', { value: w, text: w, selected: current[id] === w }));
          field.onchange = collect;
        } else {
          field = h('input', { class: 'blank-field', type: 'text', value: current[id] || '', autocomplete: 'off', spellcheck: 'false', 'aria-label': '#' + (k + 1) });
          field.oninput = collect;
        }
        field.setAttribute('data-blank', id);
        b.parentNode!.replaceChild(field, b);
      }
      if (item.wordbank) card.appendChild(h('p', { class: 'wordbank' }, h('strong', { text: t('wordbank') + ' : ' }), item.wordbank.join(' · ')));
      break;
    }
    default: {
      const ta = h('textarea', {
        class: 'input answer' + (item.type === 'CODE' ? ' code' : ''),
        rows: item.type === 'ESSAY' ? 12 : item.type === 'CODE' ? 14 : 5,
        placeholder: t('typeAnswer'),
        spellcheck: item.type === 'CODE' ? 'false' : 'true',
        dir: 'auto',
        'aria-label': t('typeAnswer'),
      });
      ta.value = typeof answer === 'string' ? answer : '';
      ta.oninput = () => setAnswer(pos, ta.value);
      if (item.type === 'CODE') {
        ta.onkeydown = (e: KeyboardEvent) => {
          if (e.key !== 'Tab') return;
          e.preventDefault();
          const s = ta.selectionStart;
          ta.value = ta.value.slice(0, s) + '    ' + ta.value.slice(ta.selectionEnd);
          ta.selectionStart = ta.selectionEnd = s + 4;
          setAnswer(pos, ta.value);
        };
      }
      card.appendChild(ta);
    }
  }
  return card;
}

function htmlText(html: string): string {
  const d = document.createElement('div');
  d.innerHTML = html;
  const mathml = d.querySelectorAll('.katex-mathml');
  for (let i = 0; i < mathml.length; i++) mathml[i]!.parentNode?.removeChild(mathml[i]!);
  return (d.textContent || '').trim();
}

// ── Time, status, telemetry ───────────────────────────────────────────────────

function startTimer(): void {
  stopTimer();
  timer = window.setInterval(tick, 1000);
}

function stopTimer(): void {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
}

function tick(): void {
  if (!session || session.submittedAt) return;
  const left = remainingS();
  if (clockEl) {
    clockEl.textContent = fmtClock(left);
    clockEl.className = 'clock' + (left <= 300 ? ' low' : '');
  }
  if (left <= 0) finishNow(true);
}

function updateStatus(): void {
  if (!statusEl) return;
  statusEl.textContent = lastSaved ? t('saved', { time: lastSaved.toLocaleTimeString(pkg.lang === 'ar' ? 'ar-MA' : pkg.lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }) : t('notSaved');
}

document.addEventListener('visibilitychange', () => logEvent(document.visibilityState === 'hidden' ? 'hidden' : 'visible'));
window.addEventListener('blur', () => logEvent('blur'));
window.addEventListener('focus', () => logEvent('focus'));
window.addEventListener('beforeunload', (e) => {
  if (session && !session.submittedAt) {
    persist();
    e.preventDefault();
    e.returnValue = t('leave');
  }
});

// ── Finish and save ───────────────────────────────────────────────────────────

function askFinish(): void {
  if (!session) return;
  const missing = order.filter((it) => !isAnswered(it, session!.answers[String(it.pos)])).length;
  confirmBox(t('finishTitle') + ' ' + (missing ? t('unanswered', { n: missing }) : t('allAnswered')), t('confirmFinish'), t('back'), () => finishNow(false));
}

function finishNow(timeUp: boolean): void {
  if (!session) return;
  stopTimer();
  if (!session.submittedAt) {
    session.submittedAt = new Date(Math.min(Date.now(), session.startedMs + pkg.durationMin * 60000 + 5000)).toISOString();
    persist();
  }
  showDone(timeUp);
}

function buildSubmission(): Submission {
  const s = session!;
  const durationS = Math.min(pkg.durationMin * 60, Math.round((Date.parse(s.submittedAt!) - s.startedMs) / 1000));
  return sealSubmission({
    format: SUBMISSION_FORMAT,
    examVersionId: pkg.examVersionId,
    snapshotSha256: pkg.snapshotSha256,
    students: s.students,
    startedAt: s.startedAt,
    submittedAt: s.submittedAt!,
    durationS: Math.max(0, durationS),
    ...(s.device ? { device: s.device } : {}),
    answers: s.answers as Submission['answers'],
    events: s.events,
  });
}

function fileName(): string {
  const first = byId(session!.students[0]!);
  const safe = (x: string) => x.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, '_');
  const parts = [first ? first.className : pkg.className || '', first && first.order != null ? String(first.order) : '', session!.students.map((id) => (byId(id) ? byId(id)!.label : id)).join('+'), pkg.title];
  return safe(parts.filter(Boolean).join('_')).slice(0, 150) + '.efsub.json';
}

async function saveFile(): Promise<void> {
  const sub = buildSubmission();
  const text = JSON.stringify(sub, null, 1);
  const name = fileName();
  const w = window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<{ createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }> }> };
  try {
    if (typeof w.showSaveFilePicker === 'function') {
      try {
        const handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Fairmark', accept: { 'application/json': ['.json'] } }] });
        const out = await handle.createWritable();
        await out.write(text);
        await out.close();
        done(name);
        return;
      } catch (e) {
        if (e && (e as { name?: string }).name === 'AbortError') return;
        // other failures (e.g. not allowed here): fall back to a normal download
      }
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = h('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      a.parentNode && a.parentNode.removeChild(a);
    }, 2000);
    done(name);
  } catch (e) {
    const msgEl = document.getElementById('save-msg');
    if (msgEl) {
      msgEl.className = 'warn';
      msgEl.textContent = t('saveFailed', { msg: e instanceof Error ? e.message : String(e) });
    }
  }
  function done(n: string) {
    savedName = n;
    if (session) {
      session.events.push({ t: elapsedS(), kind: 'save' });
      persist();
    }
    const msgEl = document.getElementById('save-msg');
    if (msgEl) {
      msgEl.className = 'ok';
      msgEl.textContent = t('savedOk', { file: n });
    }
    const btn = document.getElementById('save-btn');
    if (btn) btn.textContent = t('saveAgain');
  }
}

function showDone(timeUp: boolean): void {
  clear(root);
  const card = h('main', { class: 'card done' }, h('h1', { text: t('doneTitle') }), h('p', { class: 'meta', text: names(session!.students) + ' · ' + pkg.title }));
  if (timeUp) card.appendChild(h('p', { class: 'warn', text: t('timeUp') }));
  if (pkg.key && pkg.mode === 'IMMEDIATE') {
    const r = gradeSubmission({ items: pkg.key } as ExamSnapshot, session!.answers);
    card.appendChild(h('p', { class: 'score', text: t('score', { s: toTwenty(r.autoPoints, r.maxPoints) }) }));
  }
  card.appendChild(h('p', { text: t('doneSave') }));
  card.appendChild(h('button', { class: 'btn primary big', id: 'save-btn', type: 'button', text: savedName ? t('saveAgain') : t('saveBtn'), onclick: () => void saveFile() }));
  card.appendChild(h('p', { id: 'save-msg', 'aria-live': 'polite' }));
  card.appendChild(h('p', { class: 'muted', text: t('callTeacher') }));
  root.appendChild(card);
}

// ── In-page confirmation (no window.confirm: blocked in some kiosks) ──────────

function confirmBox(message: string, yes: string, no: string, onYes: () => void): void {
  const overlay = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' });
  const close = () => overlay.parentNode && overlay.parentNode.removeChild(overlay);
  const yesBtn = h('button', { class: 'btn primary', type: 'button', text: yes, onclick: () => (close(), onYes()) });
  const noBtn = h('button', { class: 'btn', type: 'button', text: no, onclick: close });
  overlay.appendChild(h('div', { class: 'dialog card' }, h('p', { class: 'dialog-text', text: message }), h('div', { class: 'dialog-actions' }, noBtn, yesBtn)));
  overlay.onkeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.body.appendChild(overlay);
  yesBtn.focus();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
