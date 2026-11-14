import { translate, type MessageKey } from '@fairmark/core/i18n';
import type { Lang } from '@fairmark/core/schema';
import { hashCode } from '@fairmark/core/dossier';
import { SCORE_BANDS } from '@fairmark/core/analytics';
import type { DossierData } from '@fairmark/db';

export interface ReportOptions {
  lang: Lang;
  pseudonymize: boolean;
  teacher: string;
  school: string;
  subject: string;
  generatedAt: Date;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The human-readable dossier: one self-contained HTML page (no script, no external file),
 * laid out for A4 so "Print → Save as PDF" gives the PDF the inspector expects.
 */
export function renderReport(d: DossierData, o: ReportOptions): string {
  const t = (k: string, vars: Record<string, string | number> = {}) => esc(translate(o.lang, k as MessageKey, vars));
  const locale = o.lang === 'ar' ? 'ar-MA' : o.lang;
  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const dayFmt = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtDay = (s: string) => esc(dayFmt.format(new Date(`${s.slice(0, 10)}T12:00:00`)));
  const fmtDate = (s: string) => esc(dateFmt.format(new Date(s.length === 10 ? `${s}T12:00:00` : s)));
  const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
  const num = (x: number) => x.toLocaleString(locale, { maximumFractionDigits: 2 });

  // students: real names, or S-001… in a stable order (class, then name)
  const ids = Object.keys(d.students).sort((a, b) => (d.students[a]!.className + d.students[a]!.name).localeCompare(d.students[b]!.className + d.students[b]!.name));
  const alias = new Map(ids.map((id, i) => [id, `S-${String(i + 1).padStart(3, '0')}`]));
  const who = (id: string) => esc(o.pseudonymize ? (alias.get(id) ?? 'S-???') : (d.students[id]?.name ?? '—'));

  const classNames = d.classes.map((c) => c.name).join(', ');
  const delivered = d.sessions.filter((s) => s.status === 'delivered').length;
  const postponed = d.sessions.filter((s) => s.status === 'postponed').length;
  const cancelled = d.sessions.filter((s) => s.status === 'cancelled').length;
  const today = new Date().toISOString().slice(0, 10);
  const unlogged = d.sessions.filter((s) => s.status === 'planned' && s.date < today).length;
  const helped = new Set(d.interventions.flatMap((g) => g.studentList.map((s) => s.id)));
  const gains = d.interventions.map((g) => (g.mastery.overall.before.mean !== null && g.mastery.overall.after.mean !== null ? g.mastery.overall.after.mean - g.mastery.overall.before.mean : null)).filter((x): x is number => x !== null);
  const headCode = d.integrity.headHash ? hashCode(d.integrity.headHash) : '—';

  const section = (title: string, body: string, id: string) => `<section id="${id}"><h2>${title}</h2>${body}</section>`;
  const empty = `<p class="muted">${t('dossier.r.none')}</p>`;

  const coverage = d.coverage.length
    ? d.coverage
        .map(
          (c) => `<h3>${esc(c.className)}</h3>
      <p>${t('dossier.r.coverageLine', { done: c.done, total: c.total, ratio: pct(c.ratio), expected: pct(c.expected) })}</p>
      <div class="bar"><span style="width:${c.ratio * 100}%"></span><i style="inset-inline-start:${c.expected * 100}%"></i></div>
      ${c.behindLessons.length ? `<p><strong>${t('dossier.r.behind')}</strong> ${c.behindLessons.map((l) => esc(l.title)).join(' · ')}</p>` : ''}
      ${c.gaps.length ? `<table><thead><tr><th>${t('log.date')}</th><th>${t('results.status')}</th><th>${t('session.reason')}</th></tr></thead><tbody>${c.gaps.map((g) => `<tr><td>${fmtDay(g.date)}</td><td>${t(`session.status.${g.status}`)}</td><td>${esc(g.reason)}</td></tr>`).join('')}</tbody></table>` : ''}`,
        )
        .join('')
    : empty;

  const log = d.sessions.length
    ? `<table class="log"><thead><tr><th>${t('log.date')}</th><th>${t('top.class')}</th><th>${t('log.period')}</th><th>${t('session.lesson')}</th><th>${t('session.note')}</th></tr></thead><tbody>${d.sessions
        .map(
          (s) => `<tr class="${s.status}"><td>${fmtDay(s.date)}</td><td>${esc(s.className)}</td><td dir="ltr">${esc(s.period ?? '')}</td>
          <td>${s.status === 'delivered' ? s.nodes.map((n) => `${esc(n.title)}${n.done ? ` <span class="done">(${t('session.finished')})</span>` : ''}`).join('<br>') : `<em>${t(`session.status.${s.status}`)}</em>`}</td>
          <td>${esc(s.status === 'delivered' ? s.note : s.reason)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : empty;

  const assessments = d.assessments.length
    ? d.assessments
        .map(
          (a) => `<h3>${esc(a.examTitle)} · v${a.versionN}</h3>
      <p>${t('dossier.r.assessLine', { n: a.submissions, mean: num(a.stats.mean), median: num(a.stats.median), pass: pct(a.stats.passRate) })}</p>
      <table class="bands"><tr>${a.stats.bins.map((_, i) => `<th>${SCORE_BANDS[i]}–${SCORE_BANDS[i + 1]}</th>`).join('')}</tr><tr>${a.stats.bins.map((n) => `<td>${n}</td>`).join('')}</tr></table>
      ${a.objectives.length ? `<p><strong>${t('results.mastery')}</strong> ${a.objectives.map((m) => `${esc(m.code ?? m.title)} ${pct(m.mean)}`).join(' · ')}</p>` : ''}
      ${a.flagged.length ? `<p><strong>${t('dossier.r.flagged')}</strong> ${a.flagged.map((i) => `Q${i.pos} (${i.flags.map((f) => t(`results.flag.${f}`)).join(', ')})`).join(' · ')}</p>` : ''}`,
        )
        .join('')
    : empty;

  const support = d.interventions.length
    ? d.interventions
        .map(
          (g) => `<h3>${esc(g.title)}</h3>
      <p>${t(`support.kind.${g.kind}`)} · ${esc(g.className)} · ${t(`support.status.${g.status}`)} · ${t('dossier.r.since', { date: fmtDate(g.createdAt) })}</p>
      <p><strong>${t('support.objectives')} :</strong> ${g.objectiveList.map((x) => esc(`${x.code ? `${x.code} · ` : ''}${x.title}`)).join(' ; ') || '—'}</p>
      <p><strong>${t('support.students')} :</strong> ${g.studentList.map((s) => who(s.id)).join(', ')}</p>
      <p><strong>${t('support.mastery')} :</strong> ${t('support.before')} ${pct(g.mastery.overall.before.mean)} → ${t('support.after')} ${pct(g.mastery.overall.after.mean)}</p>
      ${g.sessionList.length ? `<ul>${g.sessionList.map((s) => `<li>${fmtDay(s.date)} — ${esc(s.note)}</li>`).join('')}</ul>` : ''}
      ${g.outcome ? `<p><strong>${t('support.outcome')} :</strong> ${esc(g.outcome)}</p>` : ''}`,
        )
        .join('')
    : empty;

  const overrides = d.overrides.length
    ? `<table><thead><tr><th>${t('log.date')}</th><th>${t('dossier.r.exam')}</th><th>${t('results.student')}</th><th>${t('dossier.r.change')}</th><th>${t('results.reason')}</th></tr></thead><tbody>${d.overrides
        .map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.examTitle ?? '—')} · Q${x.pos}</td><td>${x.studentIds.map(who).join(', ') || '—'}</td><td>${x.cleared ? t('dossier.r.cleared') : `${x.from ?? '–'} → ${x.to ?? '–'}`}</td><td>${esc(x.reason)}</td></tr>`)
        .join('')}</tbody></table>`
    : empty;

  const ai = d.aiRuns.length
    ? `<table><thead><tr><th>${t('log.date')}</th><th>${t('ai.model')}</th><th>${t('dossier.r.graded')}</th><th>${t('ai.review')}</th></tr></thead><tbody>${d.aiRuns.map((r) => `<tr><td>${fmtDate(r.at)}</td><td>${esc(r.model)} <span class="muted">(${esc(r.promptVersion)})</span></td><td>${r.done}</td><td>${r.review}</td></tr>`).join('')}</tbody></table><p class="muted">${t('dossier.r.aiNote')}</p>`
    : empty;

  const anchors = d.integrity.anchors.slice(0, 40);
  const integrity = `<dl>
    <dt>${t('dossier.r.fingerprint')}</dt><dd dir="ltr"><code>${esc(d.integrity.fingerprint ?? '—')}</code></dd>
    <dt>${t('dossier.r.chain')}</dt><dd>${t('dossier.r.chainLine', { n: d.integrity.length })} · ${d.integrity.verdict.ok ? t('dossier.r.chainOk') : `<strong class="bad">${t('dossier.r.chainBad')}</strong>`}</dd>
    <dt>${t('dossier.r.head')}</dt><dd dir="ltr"><code class="big">${esc(headCode)}</code> · #${d.integrity.headSeq}<br><code class="small">${esc(d.integrity.headHash)}</code></dd>
    <dt>${t('dossier.r.clock')}</dt><dd>${d.integrity.clockAnomalies}</dd>
  </dl>
  <h3>${t('dossier.r.anchors')}</h3>
  ${anchors.length ? `<table><thead><tr><th>${t('log.date')}</th><th>${t('support.kind')}</th><th>Code</th><th>#</th></tr></thead><tbody>${anchors.map((a) => `<tr><td>${fmtDate(a.at)}</td><td>${t(`dossier.anchor.${a.kind}`)}</td><td dir="ltr"><code>${esc(a.code)}</code></td><td>${a.targetSeq}</td></tr>`).join('')}</tbody></table>` : empty}
  <h3>${t('dossier.r.howTitle')}</h3>
  <p>${t('dossier.r.how')}</p>
  <p class="muted">${t('dossier.r.limits')}</p>
  ${o.pseudonymize ? `<p class="muted">${t('dossier.r.pseudo')}</p>` : ''}`;

  const kpis = `<div class="kpis">
    ${d.coverage.map((c) => `<div><b>${pct(c.ratio)}</b><span>${t('dossier.r.kpiCoverage', { cls: c.className })}</span></div>`).join('')}
    <div><b>${delivered}</b><span>${t('dossier.r.kpiDelivered')}</span></div>
    <div><b>${postponed + cancelled}</b><span>${t('dossier.r.kpiMissed')}</span></div>
    ${unlogged ? `<div class="warn"><b>${unlogged}</b><span>${t('dossier.r.kpiUnlogged')}</span></div>` : ''}
    <div><b>${d.assessments.length}</b><span>${t('dossier.r.kpiAssessments')}</span></div>
    <div><b>${helped.size}</b><span>${t('dossier.r.kpiHelped')}${gains.length ? ` · ${gains.reduce((a, b) => a + b, 0) / gains.length >= 0 ? '+' : ''}${Math.round((gains.reduce((a, b) => a + b, 0) / gains.length) * 100)} pts` : ''}</span></div>
  </div>`;

  return `<!doctype html>
<html lang="${o.lang}" dir="${o.lang === 'ar' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${t('dossier.r.title')} · ${esc(classNames)} · ${esc(d.scope.from)} → ${esc(d.scope.to)}</title>
<style>${CSS}</style>
</head>
<body>
<header class="cover">
  <p class="brand">Fairmark</p>
  <h1>${t('dossier.r.title')}</h1>
  <dl>
    ${o.teacher ? `<dt>${t('dossier.teacher')}</dt><dd>${esc(o.teacher)}</dd>` : ''}
    ${o.school ? `<dt>${t('dossier.school')}</dt><dd>${esc(o.school)}</dd>` : ''}
    ${o.subject ? `<dt>${t('prog.subject')}</dt><dd>${esc(o.subject)}</dd>` : ''}
    <dt>${t('dossier.classes')}</dt><dd>${esc(classNames)}</dd>
    <dt>${t('dossier.r.period')}</dt><dd>${fmtDate(d.scope.from)} → ${fmtDate(d.scope.to)}</dd>
    <dt>${t('dossier.r.generated')}</dt><dd>${esc(o.generatedAt.toLocaleString(locale))}</dd>
    <dt>${t('dossier.r.head')}</dt><dd dir="ltr"><code class="big">${esc(headCode)}</code></dd>
    <dt>${t('dossier.r.fingerprint')}</dt><dd dir="ltr"><code>${esc(d.integrity.fingerprint ?? '—')}</code></dd>
  </dl>
  ${kpis}
</header>
${section(`1. ${t('dossier.r.coverage')}`, coverage, 'coverage')}
${section(`2. ${t('planner.tab.log')}`, log, 'log')}
${section(`3. ${t('dossier.r.assessments')}`, assessments, 'assessments')}
${section(`4. ${t('nav.support')}`, support, 'support')}
${section(`5. ${t('dossier.r.overrides')}`, overrides, 'overrides')}
${section(`6. ${t('settings.ai')}`, ai, 'ai')}
${section(`7. ${t('dossier.r.integrity')}`, integrity, 'integrity')}
</body>
</html>`;
}

const CSS = `
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 900px; padding: 24px; color: #111; background: #fff; font: 11pt/1.45 'Segoe UI', Tahoma, system-ui, sans-serif; }
h1 { font-size: 22pt; margin: 4px 0 12px; }
h2 { font-size: 14pt; border-bottom: 2px solid #0f4c5c; padding-bottom: 4px; margin-top: 28px; color: #0f4c5c; }
h3 { font-size: 11.5pt; margin: 16px 0 4px; }
p { margin: 4px 0; }
.brand { color: #0f4c5c; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; margin: 0; }
.cover dl, section dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 8px 0 16px; }
dt { color: #555; } dd { margin: 0; overflow-wrap: anywhere; }
code { font-family: Consolas, ui-monospace, monospace; } code.big { font-size: 13pt; font-weight: 700; } code.small { font-size: 8pt; color: #555; }
.kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin: 12px 0; }
.kpis div { border: 1px solid #d7dcd6; border-radius: 6px; padding: 8px; display: flex; flex-direction: column; }
.kpis b { font-size: 16pt; color: #0f4c5c; } .kpis span { font-size: 9pt; color: #444; } .kpis .warn b { color: #b45309; }
table { width: 100%; border-collapse: collapse; margin: 6px 0 10px; font-size: 9.5pt; }
th, td { border: 1px solid #d7dcd6; padding: 3px 6px; text-align: start; vertical-align: top; }
th { background: #f1f4f1; font-weight: 600; }
table.log tr.postponed td, table.log tr.cancelled td { background: #fff7ed; }
table.log tr.planned td { background: #fef2f2; }
.bands td, .bands th { text-align: center; }
.bar { position: relative; height: 8px; background: #e5e9e4; border-radius: 4px; margin: 4px 0 8px; max-width: 420px; }
.bar span { position: absolute; inset-block: 0; inset-inline-start: 0; background: #0f4c5c; border-radius: 4px; }
.bar i { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #111; }
.done { color: #1b7a43; font-size: 9pt; } .muted { color: #555; font-size: 9.5pt; } .bad { color: #b42318; }
section { break-inside: auto; } h2, h3 { break-after: avoid; } tr { break-inside: avoid; }
#log { break-before: page; } #integrity { break-before: page; }
@media print { body { padding: 0; max-width: none; } }
`;
