export interface SessionEvent {
  t: number;
  kind: 'blur' | 'focus' | 'hidden' | 'visible' | 'resume' | 'save';
}

/** Everything needed to resume after a crash, a closed tab or a power cut. */
export interface Session {
  examVersionId: string;
  students: string[];
  startedAt: string;
  startedMs: number;
  answers: Record<string, unknown>;
  flags: number[];
  events: SessionEvent[];
  index: number;
  device: string;
  submittedAt: string | null;
}

const PREFIX = 'fairmark:';

/** One key per exam version and student(s): two students on the same PC never share a session (audit D5). */
export const sessionKey = (versionId: string, students: string[]) => PREFIX + versionId + ':' + students.join('+');

function storage(): Storage | null {
  try {
    const s = window.localStorage;
    const probe = PREFIX + 'probe';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch (e) {
    return null;
  }
}

export const storageAvailable = (): boolean => storage() !== null;

export function loadSession(key: string): Session | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(key);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch (e) {
    return null;
  }
}

export function saveSession(key: string, session: Session): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(key, JSON.stringify(session));
    return true;
  } catch (e) {
    return false;
  }
}

/** Sessions for this exam version on this computer, newest first. */
export function sessionsForVersion(versionId: string): { key: string; session: Session }[] {
  const s = storage();
  if (!s) return [];
  const out: { key: string; session: Session }[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (!k || k.indexOf(PREFIX + versionId + ':') !== 0) continue;
    const session = loadSession(k);
    if (session) out.push({ key: k, session });
  }
  return out.sort((a, b) => b.session.startedMs - a.session.startedMs);
}

/**
 * Finished sessions of other exams are removed when a new exam starts on this computer.
 * A finished session of *this* exam is kept, so "Save again" works until the next exam (audit D4).
 */
export function cleanupOtherExams(versionId: string): void {
  const s = storage();
  if (!s) return;
  const remove: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (!k || k.indexOf(PREFIX) !== 0 || k.indexOf(PREFIX + versionId + ':') === 0) continue;
    const session = loadSession(k);
    if (session && session.submittedAt) remove.push(k);
  }
  for (const k of remove) s.removeItem(k);
}
