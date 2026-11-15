/**
 * Model library helpers: tiers, memory fit and runtime request shapes. Pure functions, shared by
 * the teacher app (Settings, the grading worker) and tools/llm-eval.
 *
 * The teacher can swap models at any time: a model that does not fit can be replaced by a lighter
 * one, and a stronger PC can run a larger model. Every AI grade stores the model,
 * its file hash and the prompt version, so a change of model never silently rewrites old grades.
 */
import type { GradingRequest } from './grading.ts';

export type ModelKind = 'gguf' | 'ollama';
export type ModelTier = 'light' | 'standard' | 'large';

export const GB = 1024 ** 3;

/** Approximate parameter count (billions) from a file or tag name: "E2B", "1.5b", "4B", "8b"… */
export function paramsFromName(name: string): number | null {
  const m = /(?:^|[^a-z0-9])e?(\d+(?:[.,]\d+)?)\s*b(?![a-z])/i.exec(name.replace(/_/g, '-'));
  return m ? Number(m[1]!.replace(',', '.')) : null;
}

/** "Effective" sizes (Gemma's E2B, E4B): the file is larger, but only part of it stays in memory. */
export function effectiveParams(name: string): number | null {
  const m = /(?:^|[^a-z0-9])e(\d+(?:[.,]\d+)?)\s*b(?![a-z])/i.exec(name.replace(/_/g, '-'));
  return m ? Number(m[1]!.replace(',', '.')) : null;
}

/**
 * Light ≈ up to 2B (runs on 4 GB laptops), standard ≈ 3–5B (8 GB), large ≈ 7B+ (16 GB).
 * For "effective" sizes (E2B) the name is what counts; otherwise the larger of the size in the
 * name and the size implied by the file (Q4 ≈ 0.6 GB per billion).
 */
export function tierFor(name: string, sizeBytes: number | null): ModelTier {
  const eff = effectiveParams(name);
  const fromName = paramsFromName(name);
  const fromFile = sizeBytes ? sizeBytes / GB / 0.6 : null;
  const p = eff ?? (fromName === null && fromFile === null ? 4 : Math.max(fromName ?? 0, fromFile ?? 0));
  return p <= 2.2 ? 'light' : p <= 5.5 ? 'standard' : 'large';
}

/**
 * RAM the runtime needs: resident weights + KV cache for one slot + runtime overhead.
 * Measured on the reference laptop (i5-10210U, 4 GB): Gemma 3 1B ≈ 0.98 GB peak; Gemma 4 E2B
 * (3.2 GB file) ≈ 1.5 GB resident — the per-layer embeddings stay mapped on disk.
 */
export function ramNeeded(sizeBytes: number, ctx = 4096, name = ''): number {
  const eff = effectiveParams(name);
  const weights = eff !== null ? Math.min(sizeBytes, eff * 0.75 * GB) : sizeBytes;
  return weights + (ctx / 4096) * 0.35 * GB + 0.25 * GB;
}

export type Fit = 'ok' | 'tight' | 'no';

/**
 * Whether the model fits in this PC's memory. "tight" works but swaps when other apps are open
 * (the reference 4 GB laptop has ~0.85 GB free with Windows alone): close other programs first.
 */
export function memoryFit(sizeBytes: number, mem: { total: number; available: number }, ctx = 4096, name = ''): Fit {
  const need = ramNeeded(sizeBytes, ctx, name);
  if (need <= mem.available) return 'ok';
  // Windows can page out other programs; above ~85 % of physical RAM it thrashes.
  return need <= mem.total * 0.85 ? 'tight' : 'no';
}

/** Threads for CPU inference: physical cores, at most 8 (more rarely helps on laptops). */
export function threadsFor(physicalCores: number): number {
  return Math.max(1, Math.min(8, physicalCores || 2));
}

/**
 * Suggestions shown when the library is empty. Names only: files come from USB or Ollama.
 * Measured with tools/llm-eval (reports/): Gemma 4 E2B grades like a teacher (κ 0.91) in ~27 s per
 * answer on the 4 GB reference laptop; 1B models (Gemma 3 1B: κ 0.17) are too unreliable to suggest.
 */
export const SUGGESTED_MODELS: Record<ModelTier, string[]> = {
  light: ['Gemma 4 E2B Instruct (Q4_K_M)'],
  standard: ['Gemma 4 E4B Instruct (Q4_K_M)', 'Qwen3 4B (Q4_K_M)'],
  large: ['Qwen3 8B (Q4_K_M)'],
};

const SAMPLING = { temperature: 0, seed: 42 } as const;
export const MAX_REPLY_TOKENS = 700;

/**
 * Request body for one grading call.
 * - llama-server (bundled): OpenAI-compatible /v1/chat/completions with a JSON-schema grammar.
 * - Ollama: native /api/chat with `format` = the schema.
 * Thinking is switched off for both: reasoning models (Gemma 4, Qwen3…) otherwise spend the whole
 * token budget thinking and never write the JSON, and grading gets 3–4× slower.
 */
export function chatRequest(kind: ModelKind, model: string, req: GradingRequest, ctx = 4096): { path: string; body: unknown } {
  if (kind === 'ollama')
    return {
      path: '/api/chat',
      body: { model, messages: req.messages, format: req.schema, stream: false, think: false, options: { ...SAMPLING, num_ctx: ctx, num_predict: MAX_REPLY_TOKENS } },
    };
  return {
    path: '/v1/chat/completions',
    body: {
      messages: req.messages,
      ...SAMPLING,
      max_tokens: MAX_REPLY_TOKENS,
      response_format: { type: 'json_schema', json_schema: { name: 'grade', strict: true, schema: req.schema } },
      chat_template_kwargs: { enable_thinking: false },
    },
  };
}

/** The reply text, whatever the runtime. Reasoning traces are ignored: only the answer is graded. */
export function replyText(kind: ModelKind, json: unknown): { text: string; truncated: boolean } {
  const j = json as {
    message?: { content?: string };
    done_reason?: string;
    choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  };
  if (kind === 'ollama') return { text: j.message?.content ?? '', truncated: j.done_reason === 'length' };
  const c = j.choices?.[0];
  return { text: c?.message?.content ?? '', truncated: c?.finish_reason === 'length' };
}

