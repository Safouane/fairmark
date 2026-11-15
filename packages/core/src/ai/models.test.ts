import { describe, expect, it } from 'vitest';
import { buildGradingRequest } from './grading.ts';
import { chatRequest, GB, memoryFit, paramsFromName, replyText, threadsFor, tierFor } from './models.ts';

describe('model library helpers', () => {
  it('reads the size from common file and tag names', () => {
    expect(paramsFromName('gemma-4-E2B-it-Q4_K_M.gguf')).toBe(2);
    expect(paramsFromName('Llama-3.2-1B-Instruct-Q4_K_M.gguf')).toBe(1);
    expect(paramsFromName('qwen2.5:1.5b')).toBe(1.5);
    expect(paramsFromName('gemma3:4b')).toBe(4);
    expect(paramsFromName('Qwen3-8B-Q4_K_M')).toBe(8);
    expect(paramsFromName('mistral-instruct.gguf')).toBeNull();
  });

  it('assigns light / standard / large tiers', () => {
    expect(tierFor('Llama-3.2-1B-Instruct-Q4_K_M.gguf', 0.8 * GB)).toBe('light');
    expect(tierFor('gemma3:4b', null)).toBe('standard');
    expect(tierFor('Qwen3-8B', null)).toBe('large');
    expect(tierFor('unknown.gguf', 0.9 * GB)).toBe('light'); // falls back to file size
    expect(tierFor('gemma-4-E2B-it-Q4_K_M.gguf', 3.2 * GB)).toBe('light'); // "effective 2B": the 3.2 GB file is mostly mapped, not resident
    expect(tierFor('Qwen3-4B-Q4_K_M.gguf', 2.5 * GB)).toBe('standard');
  });

  it('checks memory fit against the reference 4 GB laptop and a stronger PC', () => {
    const laptop = { total: 3.8 * GB, available: 0.85 * GB };
    expect(memoryFit(0.8 * GB, laptop)).toBe('tight'); // 1B: works once other programs are closed
    expect(memoryFit(3.2 * GB, laptop)).toBe('no'); // a dense 3.2 GB model does not fit
    expect(memoryFit(3.2 * GB, laptop, 4096, 'gemma-4-E2B-it-Q4_K_M')).toBe('tight'); // measured: runs, ~1.5 GB resident
    const desktop = { total: 16 * GB, available: 9 * GB };
    expect(memoryFit(3.2 * GB, desktop)).toBe('ok');
    expect(threadsFor(4)).toBe(4);
    expect(threadsFor(16)).toBe(8);
  });

  it('switches thinking off and constrains the reply to the schema on both runtimes', () => {
    const item = { pos: 1, questionId: 'q', revision: 1, points: 2, stemHtml: '<p>Q</p>', payload: { type: 'SHORT_ANSWER' as const }, objectiveIds: [] };
    const req = buildGradingRequest(item, 'answer', 'en', { feedback: 'CONCISE' });
    const llama = chatRequest('gguf', 'm', req) as { path: string; body: Record<string, any> };
    expect(llama.path).toBe('/v1/chat/completions');
    expect(llama.body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(llama.body.response_format.json_schema.schema).toBe(req.schema);
    const ollama = chatRequest('ollama', 'gemma3:4b', req) as { path: string; body: Record<string, any> };
    expect(ollama.body).toMatchObject({ model: 'gemma3:4b', think: false, stream: false, format: req.schema });
  });

  it('reads only the answer, never the reasoning trace', () => {
    expect(replyText('gguf', { choices: [{ message: { content: '', reasoning_content: '{"x":1}' }, finish_reason: 'length' }] })).toEqual({ text: '', truncated: true });
    expect(replyText('ollama', { message: { content: '{}' }, done_reason: 'stop' })).toEqual({ text: '{}', truncated: false });
  });
});

describe('quality check', async () => {
  const { CALIBRATION_SET, qualityVerdict, runQualityCheck } = await import('./calibration.ts');
  const { scoreReply, criteriaFor } = await import('./grading.ts');
  const ai = { allowPartial: true, fullCreditThreshold: 0.8, reviewBelowConfidence: 0.6 };
  /** A fake model that answers every criterion the same way. */
  const constant = (met: 'yes' | 'no') => async (c: (typeof CALIBRATION_SET)[number]) => {
    const crit = criteriaFor(c.item);
    const raw = JSON.stringify({ criteria: crit.map((x) => ({ id: x.id, evidence: 'x', check: 'x', met })), feedback: '', confidence: 0.9 });
    return { grade: scoreReply(raw, c.item, crit, ai), ms: 1000 };
  };
  const teacherLike = async (c: (typeof CALIBRATION_SET)[number]) => ({ grade: { ...(await constant('yes')(c)).grade, points: c.teacher }, ms: 2000 });

  it('flags a model that gives everything full marks, and passes one that grades like the teacher', async () => {
    expect((await runQualityCheck(constant('yes'), 'v')).verdict).toBe('poor');
    const good = await runQualityCheck(teacherLike, 'v');
    expect(good).toMatchObject({ n: 8, qwk: 1, mae: 0, verdict: 'good', avgS: 2 });
    expect(CALIBRATION_SET.map((c) => c.lang)).toEqual(expect.arrayContaining(['fr', 'ar', 'en']));
    expect(qualityVerdict({ qwk: 0.6, mae: 0.2, unusable: 0, n: 8 })).toBe('fair');
    expect(qualityVerdict({ qwk: 0.95, mae: 0.05, unusable: 3, n: 8 })).toBe('poor');
  });
});
