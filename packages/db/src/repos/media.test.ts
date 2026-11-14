import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { base64ToBytes } from '@fairmark/core/media';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { createBank } from './banks.ts';
import { getMediaDataUrl, getMediaInfo, putMedia } from './media.ts';
import { getQuestion, saveQuestion } from './questions.ts';

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let driver: NodeSqliteDriver;
let db: Store;
beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
});
afterEach(() => driver.close());

describe('media', () => {
  it('stores an image once, by content hash, and logs it with the hash as evidence', async () => {
    const bytes = base64ToBytes(PNG_1PX);
    const first = await putMedia(db, { bytes, width: 1, height: 1 });
    const again = await putMedia(db, { bytes, width: 1, height: 1 });
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(first.info).toMatchObject({ mime: 'image/png', size: bytes.length });
    expect(await getMediaDataUrl(db, first.info.sha256)).toBe(`data:image/png;base64,${PNG_1PX}`);
    expect(await getMediaInfo(db, [first.info.sha256, 'f'.repeat(64)])).toHaveLength(1);
    const log = (await db.readLog()).filter((e) => e.kind === 'media.added');
    expect(log).toHaveLength(1);
    expect(log[0]!.evidence).toEqual([first.info.sha256]);
  });

  it('rejects non-images (including SVG) and keeps stored media immutable', async () => {
    await expect(putMedia(db, { bytes: new TextEncoder().encode('<svg onload="alert(1)"/>'), width: 10, height: 10 })).rejects.toThrow(/Unsupported/);
    const { info } = await putMedia(db, { bytes: base64ToBytes(PNG_1PX), width: 1, height: 1 });
    await expect(driver.batch([{ sql: "UPDATE media SET data = 'x' WHERE sha256 = ?", params: [info.sha256] }])).rejects.toThrow(/immutable/);
  });

  it('lets questions reference stored images and refuses unknown ones', async () => {
    const bankId = await createBank(db, { name: 'Géométrie' });
    const { info } = await putMedia(db, { bytes: base64ToBytes(PNG_1PX), width: 1, height: 1 });
    const q = (stemHtml: string) => ({
      stemHtml,
      points: 1,
      difficulty: 'MEDIUM' as const,
      objectiveIds: [],
      payload: { type: 'SHORT_ANSWER' as const },
    });
    const { id } = await saveQuestion(db, { bankId, question: q(`<p><img data-media="${info.sha256}" alt="Triangle"></p>`) });
    expect((await getQuestion(db, id))?.question.stemHtml).toContain(info.sha256);
    await expect(saveQuestion(db, { bankId, question: q(`<p>Voir <img data-media="${'0'.repeat(64)}" alt="?"></p>`) })).rejects.toThrow(/not stored/);
  });
});
