#!/usr/bin/env node
// Measures how well a local model grades like the teacher, on a golden set of answers.
//
//   node --experimental-strip-types tools/llm-eval/run.mts --url http://127.0.0.1:8080 --label gemma-4-e2b
//   node --experimental-strip-types tools/llm-eval/run.mts --kind ollama --model gemma3:4b --label gemma3-4b
//
// Options: --golden <file> (default tools/llm-eval/golden.json), --out <dir> (default tools/llm-eval/reports).
// Uses exactly the app's prompt, schema and scoring (packages/core/src/ai), so the numbers are the
// ones teachers will get. Report: MAE, share within ±10 %, quadratic weighted kappa, unusable
// replies, latency (mean, p95), overall and per language. Run each candidate model on the same PC.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agreement, buildGradingRequest, chatRequest, PROMPT_VERSION, replyText, scoreReply, type ModelKind } from '../../packages/core/src/ai/index.ts';

interface GoldenItem {
  id: string;
  lang: 'fr' | 'en' | 'ar';
  points: number;
  question: string;
  modelAnswer?: string;
  rubric?: { id: string; description: string; points: number }[];
  answers: { text: string; teacher: number }[];
}

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : fallback;
};
const kind = (arg('kind', 'gguf') as ModelKind) ?? 'gguf';
const url = arg('url', kind === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:8080')!;
const model = arg('model', 'local')!;
const label = arg('label', model)!;
const golden = JSON.parse(readFileSync(arg('golden', join(here, 'golden.json'))!, 'utf8')) as { items: GoldenItem[] };
const ai = { allowPartial: true, fullCreditThreshold: 0.8, reviewBelowConfidence: 0.6, feedback: 'CONCISE' as const };

interface Row {
  item: string;
  lang: string;
  teacher: number;
  model: number | null;
  ms: number;
  review: string | null;
  feedback: string;
}
const rows: Row[] = [];

for (const g of golden.items) {
  const item = {
    pos: 1,
    questionId: g.id,
    revision: 1,
    points: g.points,
    stemHtml: `<p>${g.question.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`,
    payload: { type: 'SHORT_ANSWER' as const },
    modelAnswer: g.modelAnswer,
    rubric: g.rubric,
    objectiveIds: [],
  };
  for (const a of g.answers) {
    const req = buildGradingRequest(item, a.text, g.lang, ai);
    const { path, body } = chatRequest(kind, model, req);
    const t0 = performance.now();
    let text = '';
    try {
      const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      text = replyText(kind, await res.json()).text;
    } catch (err) {
      console.error(`  request failed: ${(err as Error).message}`);
    }
    const ms = Math.round(performance.now() - t0);
    const grade = scoreReply(text, item, req.criteria, ai);
    rows.push({ item: g.id, lang: g.lang, teacher: a.teacher / g.points, model: grade.ratio, ms, review: grade.reviewReason, feedback: grade.feedback });
    console.log(`${g.id.padEnd(22)} teacher ${a.teacher}/${g.points}  model ${grade.points ?? '–'}/${g.points}  ${(ms / 1000).toFixed(1)} s${grade.reviewReason ? `  [${grade.reviewReason}]` : ''}`);
  }
}

const summarize = (rs: Row[]) => {
  const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
  return {
    ...agreement(rs.map((r) => ({ teacher: r.teacher, model: r.model }))),
    meanS: Math.round(ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length) / 100) / 10,
    p95S: Math.round((ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))] ?? 0) / 100) / 10,
    review: rs.filter((r) => r.review).length,
  };
};
const report = {
  label,
  kind,
  model,
  promptVersion: PROMPT_VERSION,
  date: new Date().toISOString(),
  overall: summarize(rows),
  byLang: Object.fromEntries([...new Set(rows.map((r) => r.lang))].map((l) => [l, summarize(rows.filter((r) => r.lang === l))])),
  rows,
};
console.log('\n', JSON.stringify({ overall: report.overall, byLang: report.byLang }, null, 1));
const out = arg('out', join(here, 'reports'))!;
mkdirSync(out, { recursive: true });
const file = join(out, `${label}-${report.date.slice(0, 10)}.json`);
writeFileSync(file, JSON.stringify(report, null, 1) + '\n');
console.log(`report → ${file}`);
