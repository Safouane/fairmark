/**
 * Curriculum carried by a question file (`curriculum: [{ code, kind, parent, title }]`): read it,
 * then plan what an import would do against the teacher's own curriculum. Pure: the database
 * repo writes the plan, the import screen shows it, the tests check it.
 */

export type NodeKind = 'subject' | 'unit' | 'lesson' | 'objective';
export const NODE_KINDS: readonly NodeKind[] = ['subject', 'unit', 'lesson', 'objective'];

/** Which kinds may sit under which parent: subject → unit → lesson → objective (objectives may also hang off a unit). */
export const ALLOWED_PARENT: Record<NodeKind, readonly (NodeKind | null)[]> = {
  subject: [null],
  unit: ['subject'],
  lesson: ['unit'],
  objective: ['lesson', 'unit'],
};

export const canPlace = (kind: NodeKind, parentKind: NodeKind | null): boolean => ALLOWED_PARENT[kind].includes(parentKind);

export interface CurriculumEntry {
  code: string;
  kind: NodeKind;
  /** Code of the parent (earlier in the file, or already in the teacher's curriculum), or null for a subject. */
  parent: string | null;
  title: string;
}

export type CurriculumIssueCode = 'notList' | 'entryInvalid' | 'kindUnknown' | 'codeMissing' | 'titleMissing' | 'codeDuplicate' | 'parentOrder' | 'parentKind' | 'parentMissing';

export interface CurriculumIssue {
  /** 1-based position in the file's `curriculum` list (0 for the list itself). */
  index: number;
  code: CurriculumIssueCode;
  params?: Record<string, string | number>;
}

const KIND_ALIASES: Record<string, NodeKind> = {
  subject: 'subject', matiere: 'subject', 'matière': 'subject', discipline: 'subject',
  unit: 'unit', unite: 'unit', 'unité': 'unit', module: 'unit', chapter: 'unit', chapitre: 'unit',
  lesson: 'lesson', lecon: 'lesson', 'leçon': 'lesson', sequence: 'lesson', 'séquence': 'lesson',
  objective: 'objective', objectif: 'objective', goal: 'objective',
};

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

/** Reads the file's `curriculum` list. Entries with a problem are left out and reported. */
export function parseCurriculum(raw: unknown): { entries: CurriculumEntry[]; issues: CurriculumIssue[] } {
  const entries: CurriculumEntry[] = [];
  const issues: CurriculumIssue[] = [];
  if (raw === undefined || raw === null) return { entries, issues };
  if (!Array.isArray(raw)) return { entries, issues: [{ index: 0, code: 'notList' }] };
  const seen = new Map<string, number>(); // lower-case code → 1-based index
  const kindOf = new Map<string, NodeKind>();
  raw.slice(0, 5000).forEach((value, i) => {
    const index = i + 1;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return void issues.push({ index, code: 'entryInvalid' });
    const o = value as Record<string, unknown>;
    const code = clean(o.code, 64);
    if (!code) return void issues.push({ index, code: 'codeMissing' });
    const kind = typeof o.kind === 'string' ? KIND_ALIASES[o.kind.trim().toLowerCase()] : undefined;
    if (!kind) return void issues.push({ index, code: 'kindUnknown', params: { code, kind: String(o.kind ?? '') } });
    const title = clean(o.title ?? o.name, 200);
    if (!title) return void issues.push({ index, code: 'titleMissing', params: { code } });
    const key = code.toLowerCase();
    if (seen.has(key)) return void issues.push({ index, code: 'codeDuplicate', params: { code, n: seen.get(key)! } });
    const parent = clean(o.parent, 64);
    if (parent) {
      const pk = parent.toLowerCase();
      // A parent named later in the file: the list must go from the top down.
      const later = raw.slice(index).some((x) => x && typeof x === 'object' && clean((x as Record<string, unknown>).code, 64)?.toLowerCase() === pk);
      if (!seen.has(pk) && later) return void issues.push({ index, code: 'parentOrder', params: { code, parent } });
      if (seen.has(pk) && !canPlace(kind, kindOf.get(pk)!)) return void issues.push({ index, code: 'parentKind', params: { code, kind, parent, parentKind: kindOf.get(pk)! } });
    } else if (!canPlace(kind, null)) return void issues.push({ index, code: 'parentMissing', params: { code, kind } });
    seen.set(key, index);
    kindOf.set(key, kind);
    entries.push({ code, kind, parent, title });
  });
  return { entries, issues };
}

/** A node of the teacher's curriculum, flat. */
export interface ExistingNode {
  id: string;
  parentId: string | null;
  kind: NodeKind;
  code: string | null;
  title: string;
  position: number;
}

export interface PlannedNode {
  id: string;
  parentId: string | null;
  kind: NodeKind;
  code: string;
  title: string;
  position: number;
}

export interface PlannedRename {
  id: string;
  code: string;
  from: string;
  to: string;
}

export type CurriculumConflict =
  | { code: string; reason: 'kind'; existing: NodeKind; file: NodeKind }
  | { code: string; reason: 'parent'; existing: string | null; file: string | null }
  | { code: string; reason: 'parentUnknown'; parent: string }
  | { code: string; reason: 'parentKind'; kind: NodeKind; parent: string; parentKind: NodeKind };

export interface CurriculumPlan {
  create: PlannedNode[];
  /** Same code, other title: applied only if the teacher asks for it. */
  rename: PlannedRename[];
  /** Same code but another kind or another place: the import is blocked. */
  conflicts: CurriculumConflict[];
  /** Codes of the file found in the teacher's curriculum (any letter case). */
  existing: string[];
  /** Lower-case code → node id (existing or allocated now), for every entry of the file. */
  codeToId: Map<string, string>;
}

/**
 * What importing `entries` into `existing` would do. Codes match without letter case. Node ids
 * are allocated here, up front: the store queues writes until commit, so a node created earlier
 * in the import transaction cannot be found by a select later in it.
 */
export function planCurriculum(existing: readonly ExistingNode[], entries: readonly CurriculumEntry[], newId: () => string): CurriculumPlan {
  const byCode = new Map<string, ExistingNode>();
  const byId = new Map(existing.map((n) => [n.id, n]));
  for (const n of existing) if (n.code?.trim() && !byCode.has(n.code.trim().toLowerCase())) byCode.set(n.code.trim().toLowerCase(), n);
  const nextPos = new Map<string | null, number>();
  for (const n of existing) nextPos.set(n.parentId, Math.max(nextPos.get(n.parentId) ?? 0, n.position + 1));

  const plan: CurriculumPlan = { create: [], rename: [], conflicts: [], existing: [], codeToId: new Map() };
  const kindOfId = new Map<string, NodeKind>(existing.map((n) => [n.id, n.kind]));
  const codeOfId = (id: string | null) => (id ? (byId.get(id)?.code ?? plan.create.find((c) => c.id === id)?.code ?? id) : null);

  for (const e of entries) {
    const key = e.code.toLowerCase();
    let parentId: string | null = null;
    if (e.parent) {
      const pk = e.parent.toLowerCase();
      parentId = plan.codeToId.get(pk) ?? byCode.get(pk)?.id ?? null;
      if (!parentId) {
        plan.conflicts.push({ code: e.code, reason: 'parentUnknown', parent: e.parent });
        continue;
      }
    }
    const found = byCode.get(key);
    if (found) {
      plan.codeToId.set(key, found.id);
      plan.existing.push(e.code);
      if (found.kind !== e.kind) plan.conflicts.push({ code: e.code, reason: 'kind', existing: found.kind, file: e.kind });
      else if (found.parentId !== parentId) plan.conflicts.push({ code: e.code, reason: 'parent', existing: codeOfId(found.parentId), file: e.parent });
      else if (found.title !== e.title) plan.rename.push({ id: found.id, code: found.code ?? e.code, from: found.title, to: e.title });
      continue;
    }
    const parentKind = parentId ? kindOfId.get(parentId)! : null;
    if (!canPlace(e.kind, parentKind)) {
      plan.conflicts.push({ code: e.code, reason: 'parentKind', kind: e.kind, parent: e.parent ?? '', parentKind: parentKind ?? 'subject' });
      continue;
    }
    const id = newId();
    const position = nextPos.get(parentId) ?? 0;
    nextPos.set(parentId, position + 1);
    plan.create.push({ id, parentId, kind: e.kind, code: e.code, title: e.title, position });
    plan.codeToId.set(key, id);
    kindOfId.set(id, e.kind);
  }
  return plan;
}
