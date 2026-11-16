import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { seedDemoBank, seedDemoCurriculum } from '../seed.ts';
import { Store } from '../store.ts';
import { listQuestions, type QuestionSortKey } from './questions.ts';

let driver: NodeSqliteDriver;
let db: Store;

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  await seedDemoBank(db, 230, 7, await seedDemoCurriculum(db));
});
afterEach(() => driver.close());

async function all(key: QuestionSortKey, dir: 'asc' | 'desc') {
  const out: Awaited<ReturnType<typeof listQuestions>>['items'] = [];
  let after: string | null = null;
  do {
    const page = await listQuestions(db, {}, { after, limit: 50, sort: { key, dir } });
    out.push(...page.items);
    after = page.next;
  } while (after);
  return out;
}

describe('sorting the question bank', () => {
  it('pages through every sort order without skipping or repeating a question', async () => {
    const keys: QuestionSortKey[] = ['recent', 'text', 'type', 'difficulty', 'points', 'bank', 'updated'];
    for (const key of keys)
      for (const dir of ['asc', 'desc'] as const) {
        const rows = await all(key, dir);
        expect(rows, `${key} ${dir}`).toHaveLength(230);
        expect(new Set(rows.map((r) => r.id)).size, `${key} ${dir}`).toBe(230);
      }
  });

  it('orders by the chosen column', async () => {
    const points = (await all('points', 'desc')).map((r) => r.points);
    expect(points).toEqual([...points].sort((a, b) => b - a));
    const diff = (await all('difficulty', 'asc')).map((r) => ['EASY', 'MEDIUM', 'HARD'].indexOf(r.difficulty));
    expect(diff).toEqual([...diff].sort((a, b) => a - b));
    const recent = (await listQuestions(db, {}, { limit: 5 })).items.map((r) => r.id);
    expect(recent).toEqual([...recent].sort().reverse()); // default: newest first, as before
  });
});
