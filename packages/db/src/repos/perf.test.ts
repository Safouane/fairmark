import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { seedDemoBank } from '../seed.ts';
import { Store } from '../store.ts';
import { countQuestions, listQuestions } from './questions.ts';

/**
 * Phase 2 exit criterion (docs/07-roadmap.md): with 5,000 questions, list and search
 * interactions stay under 50 ms. v1 needed 1.1 s server time + 3.6 s in the browser for
 * the same list (docs/01-audit.md).
 */
const BUDGET_MS = 50;
let driver: NodeSqliteDriver;
let db: Store;
let bankIds: string[];

beforeAll(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  ({ bankIds } = await seedDemoBank(db, 5000));
}, 60_000);
afterAll(() => driver.close());

async function medianMs(fn: () => Promise<unknown>, runs = 15): Promise<number> {
  await fn(); // warm-up
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    await fn();
    t.push(performance.now() - s);
  }
  return t.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

describe('5,000-question bank', () => {
  it('has all questions', async () => expect(await countQuestions(db)).toBe(5000));

  const cases: [string, () => Promise<unknown>][] = [
    ['first page (50 rows)', () => listQuestions(db)],
    ['deep page via cursor', async () => {
      const p = await listQuestions(db, {}, { limit: 200 });
      return listQuestions(db, {}, { after: p.next });
    }],
    ['search "dérivée"', () => listQuestions(db, { search: 'dérivée' })],
    ['search Arabic prefix', () => listQuestions(db, { search: 'الدال' })],
    ['filter bank + type + difficulty', () => listQuestions(db, { bankId: bankIds[0], type: 'MCQ_SINGLE', difficulty: 'HARD' })],
    ['count with search', () => countQuestions(db, { search: 'fonction' })],
  ];

  for (const [name, fn] of cases) {
    it(`${name} < ${BUDGET_MS} ms`, async () => {
      const ms = await medianMs(fn);
      console.log(`  ${name}: ${ms.toFixed(2)} ms`);
      expect(ms).toBeLessThan(BUDGET_MS);
    });
  }
});
