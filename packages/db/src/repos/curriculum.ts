import { canPlace, type ExistingNode, type NodeKind } from '@fairmark/core/exchange';
import { newId } from '@fairmark/core/ids';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';

export type { NodeKind };

export interface CurriculumNode {
  id: string;
  parentId: string | null;
  kind: NodeKind;
  code: string | null;
  title: string;
  position: number;
  children: CurriculumNode[];
}

interface NodeRow {
  id: string;
  parent_id: string | null;
  kind: NodeKind;
  code: string | null;
  title: string;
  position: number;
}

export async function listCurriculum(db: Store): Promise<CurriculumNode[]> {
  const rows = await db.select<NodeRow>('SELECT id, parent_id, kind, code, title, position FROM curriculum_nodes ORDER BY position, title');
  const byId = new Map<string, CurriculumNode>();
  for (const r of rows) byId.set(r.id, { id: r.id, parentId: r.parent_id, kind: r.kind, code: r.code, title: r.title, position: Number(r.position), children: [] });
  const roots: CurriculumNode[] = [];
  for (const n of byId.values()) (n.parentId ? byId.get(n.parentId)?.children : roots)?.push(n);
  return roots;
}

/** Every node, flat (for planning a curriculum import). */
export async function listCurriculumNodes(db: Store): Promise<ExistingNode[]> {
  const rows = await db.select<NodeRow>('SELECT id, parent_id, kind, code, title, position FROM curriculum_nodes ORDER BY position, title');
  return rows.map((r) => ({ id: r.id, parentId: r.parent_id, kind: r.kind, code: r.code, title: r.title, position: Number(r.position) }));
}

/** Depth-first list of objectives with their path, for pickers ("Analyse › Fonctions › Dériver…"). */
export function flattenObjectives(tree: CurriculumNode[]): { id: string; code: string | null; title: string; path: string }[] {
  const out: { id: string; code: string | null; title: string; path: string }[] = [];
  const walk = (nodes: CurriculumNode[], trail: string[]) => {
    for (const n of nodes) {
      if (n.kind === 'objective') out.push({ id: n.id, code: n.code, title: n.title, path: trail.join(' › ') });
      walk(n.children, [...trail, n.title]);
    }
  };
  walk(tree, []);
  return out;
}

const clean = (s: string, what: string, max = 200) => {
  const v = s.replace(/\s+/g, ' ').trim();
  if (!v) throw new RepoError('invalid', `${what} is required`, 'err.titleRequired');
  if (v.length > max) throw new RepoError('invalid', `${what} is limited to ${max} characters`, 'err.tooLong');
  return v;
};

export async function createNode(db: Store, input: { parentId: string | null; kind: NodeKind; title: string; code?: string | null }): Promise<string> {
  const id = newId();
  const title = clean(input.title, 'Title');
  const code = input.code?.trim() || null;
  await db.write(async (tx) => {
    let parentKind: NodeKind | null = null;
    if (input.parentId) {
      const [p] = await db.select<{ kind: NodeKind }>('SELECT kind FROM curriculum_nodes WHERE id = ?', [input.parentId]);
      if (!p) throw new RepoError('not_found', 'Parent not found', 'err.notFound');
      parentKind = p.kind;
    }
    if (!canPlace(input.kind, parentKind)) throw new RepoError('invalid', `A ${input.kind} cannot be placed under ${parentKind ?? 'the root'}`, 'err.invalidParent');
    const [m] = await db.select<{ p: number | null }>('SELECT MAX(position) AS p FROM curriculum_nodes WHERE parent_id IS ?', [input.parentId]);
    tx.exec('INSERT INTO curriculum_nodes (id, parent_id, kind, code, title, position) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      input.parentId,
      input.kind,
      code,
      title,
      Number(m?.p ?? -1) + 1,
    ]);
    tx.log({ kind: 'curriculum.node_created', entity: `curriculum_node:${id}`, payload: { parentId: input.parentId, kind: input.kind, code, title }, evidence: [] });
  });
  return id;
}

export async function updateNode(db: Store, id: string, input: { title: string; code?: string | null }): Promise<void> {
  const title = clean(input.title, 'Title');
  const code = input.code?.trim() || null;
  await db.write(async (tx) => {
    const [row] = await db.select<NodeRow>('SELECT * FROM curriculum_nodes WHERE id = ?', [id]);
    if (!row) throw new RepoError('not_found', 'Node not found', 'err.notFound');
    if (row.title === title && row.code === code) return;
    tx.exec('UPDATE curriculum_nodes SET title = ?, code = ? WHERE id = ?', [title, code, id]);
    tx.log({ kind: 'curriculum.node_updated', entity: `curriculum_node:${id}`, payload: { from: { title: row.title, code: row.code }, to: { title, code } }, evidence: [] });
  });
}

/** Swaps a node with its previous or next sibling. */
export async function moveNode(db: Store, id: string, direction: 'up' | 'down'): Promise<void> {
  await db.write(async (tx) => {
    const [row] = await db.select<NodeRow>('SELECT * FROM curriculum_nodes WHERE id = ?', [id]);
    if (!row) throw new RepoError('not_found', 'Node not found', 'err.notFound');
    const siblings = await db.select<{ id: string; position: number }>('SELECT id, position FROM curriculum_nodes WHERE parent_id IS ? ORDER BY position, title', [row.parent_id]);
    const i = siblings.findIndex((s) => s.id === id);
    const j = direction === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= siblings.length) return;
    // renumber densely, then swap, so legacy duplicate positions cannot block a move
    const order = siblings.map((s) => s.id);
    [order[i], order[j]] = [order[j]!, order[i]!];
    order.forEach((sid, pos) => tx.exec('UPDATE curriculum_nodes SET position = ? WHERE id = ?', [pos, sid]));
    tx.log({ kind: 'curriculum.node_moved', entity: `curriculum_node:${id}`, payload: { direction }, evidence: [] });
  });
}

export async function deleteNode(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [row] = await db.select<NodeRow>('SELECT * FROM curriculum_nodes WHERE id = ?', [id]);
    if (!row) throw new RepoError('not_found', 'Node not found', 'err.notFound');
    const [kids] = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM curriculum_nodes WHERE parent_id = ?', [id]);
    if (Number(kids?.n) > 0) throw new RepoError('in_use', 'Delete or move its children first', 'err.hasChildren');
    const [used] = await db.select<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM question_objectives WHERE node_id = ?) + (SELECT COUNT(*) FROM progressions WHERE node_id = ?)
            + (SELECT COUNT(*) FROM lesson_session_nodes WHERE node_id = ?) + (SELECT COUNT(*) FROM intervention_objectives WHERE node_id = ?) AS n`,
      [id, id, id, id],
    );
    if (Number(used?.n) > 0) throw new RepoError('in_use', 'Still used by questions or lessons', 'err.inUse');
    tx.exec('DELETE FROM curriculum_nodes WHERE id = ?', [id]);
    tx.log({ kind: 'curriculum.node_deleted', entity: `curriculum_node:${id}`, payload: { kind: row.kind, code: row.code, title: row.title }, evidence: [] });
  });
}
