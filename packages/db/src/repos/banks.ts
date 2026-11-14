import { newId } from '@fairmark/core/ids';
import type { Store } from '../store.ts';

export interface Bank {
  id: string;
  name: string;
  subjectNodeId: string | null;
  questionCount: number;
  createdAt: string;
}

/**
 * Domain error with a stable code and, when the UI can explain it, an i18n key
 * (`@fairmark/core/i18n` MessageKey). The English message is for logs and tests.
 */
export class RepoError extends Error {
  constructor(
    readonly code: 'not_found' | 'invalid' | 'in_use' | 'duplicate',
    message: string,
    readonly key?: string,
  ) {
    super(message);
    this.name = 'RepoError';
  }
}

export async function listBanks(db: Store): Promise<Bank[]> {
  const rows = await db.select<{ id: string; name: string; subject_node_id: string | null; created_at: string; n: number }>(
    `SELECT b.id, b.name, b.subject_node_id, b.created_at,
            (SELECT COUNT(*) FROM questions q WHERE q.bank_id = b.id AND q.deleted_at IS NULL) AS n
       FROM banks b WHERE b.deleted_at IS NULL ORDER BY b.name COLLATE NOCASE`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, subjectNodeId: r.subject_node_id, questionCount: Number(r.n), createdAt: r.created_at }));
}

const cleanName = (name: string) => {
  const n = name.replace(/\s+/g, ' ').trim();
  if (!n) throw new RepoError('invalid', 'A bank needs a name', 'err.bankName');
  if (n.length > 120) throw new RepoError('invalid', 'Bank names are limited to 120 characters', 'err.tooLong');
  return n;
};

export async function createBank(db: Store, input: { name: string; subjectNodeId?: string | null }): Promise<string> {
  const id = newId();
  const name = cleanName(input.name);
  await db.write((tx) => {
    tx.exec('INSERT INTO banks (id, name, subject_node_id, created_at) VALUES (?, ?, ?, ?)', [id, name, input.subjectNodeId ?? null, new Date().toISOString()]);
    tx.log({ kind: 'bank.created', entity: `bank:${id}`, payload: { name }, evidence: [] });
  });
  return id;
}

export async function renameBank(db: Store, id: string, name: string): Promise<void> {
  const clean = cleanName(name);
  await db.write(async (tx) => {
    const [row] = await db.select<{ name: string }>('SELECT name FROM banks WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) throw new RepoError('not_found', 'Bank not found', 'err.notFound');
    if (row.name === clean) return;
    tx.exec('UPDATE banks SET name = ? WHERE id = ?', [clean, id]);
    tx.log({ kind: 'bank.renamed', entity: `bank:${id}`, payload: { from: row.name, to: clean }, evidence: [] });
  });
}

/** Soft delete: the bank and its questions disappear from lists but stay restorable and referenced by published exams. */
export async function deleteBank(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [row] = await db.select<{ name: string }>('SELECT name FROM banks WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) throw new RepoError('not_found', 'Bank not found', 'err.notFound');
    tx.exec('UPDATE banks SET deleted_at = ? WHERE id = ?', [new Date().toISOString(), id]);
    tx.log({ kind: 'bank.deleted', entity: `bank:${id}`, payload: { name: row.name }, evidence: [] });
  });
}

export async function restoreBank(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [row] = await db.select<{ name: string }>('SELECT name FROM banks WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (!row) throw new RepoError('not_found', 'Nothing to restore', 'err.notFound');
    tx.exec('UPDATE banks SET deleted_at = NULL WHERE id = ?', [id]);
    tx.log({ kind: 'bank.restored', entity: `bank:${id}`, payload: { name: row.name }, evidence: [] });
  });
}
