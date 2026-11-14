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
    expect(tierFor('gemma-4-E2B-it-Q4_K_M.gguf', 3.2 * GB)).toBe('standard'); // "effective 2B", but a 3.2 GB file
  });

  it('checks memory fit against the reference 4 GB laptop and a stronger PC', () => {
    const laptop = { total: 3.8 * GB, available: 0.85 * GB };
    expect(memoryFit(0.8 * GB, laptop)).toBe('tight'); // 1B: works once other programs are closed
    expect(memoryFit(3.2 * GB, laptop)).toBe('no'); // 4B does not fit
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
