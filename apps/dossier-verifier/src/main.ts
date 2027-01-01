import { unzipSync } from 'fflate';
import { verifyDossier, type Check, type DossierVerdict } from '@fairmark/core/dossier';
import './style.css';

type Lang = 'fr' | 'ar' | 'en';

const M = {
  fr: {
    title: 'Vérification d’un dossier Fairmark',
    intro: 'Déposez ici le fichier .zip du dossier. Tout se passe sur cet ordinateur : rien n’est envoyé.',
    drop: 'Déposer le dossier (.zip) ou cliquer pour le choisir',
    reading: 'Lecture…',
    ok: 'Dossier intact',
    okText: 'Le journal est complet, chaque entrée est liée à la précédente, la signature et tous les fichiers correspondent.',
    bad: 'Dossier modifié ou incomplet',
    badText: 'Au moins une vérification a échoué. Le détail ci-dessous indique le fichier ou l’entrée concernée.',
    compare: 'À comparer avec le rapport imprimé et vos documents de visite :',
    fingerprint: 'Empreinte de la clé',
    head: 'Code de la dernière entrée',
    entries: 'Entrées du journal',
    period: 'Période',
    generated: 'Généré le',
    checkpoints: 'Points de contrôle signés',
    anchors: 'Ancrages enregistrés',
    clock: 'Anomalies d’horloge',
    evidence: 'Fichiers de preuve vérifiés',
    notIncluded: 'référencés mais non inclus',
    another: 'Vérifier un autre dossier',
    unzip: 'Ce fichier n’est pas un ZIP lisible.',
    honest: 'Un journal est infalsifiable une fois ancré : comparez le code de la dernière entrée avec celui noté lors d’une visite précédente ou dans le cahier de textes papier.',
    check: {
      manifest: 'Manifeste du dossier',
      files: 'Fichiers identiques à ceux signés',
      signature: 'Signature de l’enseignant',
      chain: 'Chaîne du journal (aucune entrée modifiée, retirée ou insérée)',
      head: 'Dernière entrée = celle signée',
      key: 'Clé de signature inscrite dans le journal',
      checkpoints: 'Points de contrôle quotidiens',
      evidence: 'Fichiers de preuve',
    },
    reason: {
      manifest_missing: 'manifest.json absent',
      manifest_invalid: 'manifest.json illisible',
      file_changed: 'fichier modifié',
      file_missing: 'fichier absent',
      file_unlisted: 'fichier ajouté',
      bad_signature: 'signature invalide',
      log_unreadable: 'journal illisible',
      log_missing: 'journal absent',
      seq_gap: 'entrée manquante',
      prev_mismatch: 'lien rompu',
      hash_mismatch: 'contenu modifié',
      mono_regression: 'compteur revenu en arrière',
      head_mismatch: 'le journal ne finit pas sur l’entrée signée',
      key_not_in_log: 'clé inconnue du journal',
      bad_checkpoint: 'signature de point de contrôle invalide',
      evidence_mismatch: 'preuve modifiée ou étrangère',
    },
    entry: 'entrée n°',
  },
  en: {
    title: 'Fairmark dossier verification',
    intro: 'Drop the dossier’s .zip file here. Everything happens on this computer: nothing is sent.',
    drop: 'Drop the dossier (.zip) or click to choose it',
    reading: 'Reading…',
    ok: 'Dossier intact',
    okText: 'The log is complete, every entry links to the previous one, the signature and every file match.',
    bad: 'Dossier changed or incomplete',
    badText: 'At least one check failed. The details below name the file or entry concerned.',
    compare: 'Compare with the printed report and your visit records:',
    fingerprint: 'Key fingerprint',
    head: 'Code of the last entry',
    entries: 'Log entries',
    period: 'Period',
    generated: 'Generated',
    checkpoints: 'Signed checkpoints',
    anchors: 'Recorded anchors',
    clock: 'Clock anomalies',
    evidence: 'Evidence files checked',
    notIncluded: 'referenced but not included',
    another: 'Verify another dossier',
    unzip: 'This file is not a readable ZIP.',
    honest: 'A log is tamper-evident once anchored: compare the code of the last entry with the one written during a previous visit or in the paper lesson log.',
    check: {
      manifest: 'Dossier manifest',
      files: 'Files identical to the signed ones',
      signature: 'Teacher’s signature',
      chain: 'Log chain (no entry changed, removed or inserted)',
      head: 'Last entry = the signed one',
      key: 'Signing key recorded in the log',
      checkpoints: 'Daily checkpoints',
      evidence: 'Evidence files',
    },
    reason: {
      manifest_missing: 'manifest.json missing',
      manifest_invalid: 'manifest.json unreadable',
      file_changed: 'file changed',
      file_missing: 'file missing',
      file_unlisted: 'file added',
      bad_signature: 'invalid signature',
      log_unreadable: 'log unreadable',
      log_missing: 'log missing',
      seq_gap: 'missing entry',
      prev_mismatch: 'broken link',
      hash_mismatch: 'content changed',
      mono_regression: 'counter went backwards',
      head_mismatch: 'the log does not end on the signed entry',
      key_not_in_log: 'key unknown to the log',
      bad_checkpoint: 'invalid checkpoint signature',
      evidence_mismatch: 'evidence changed or foreign',
    },
    entry: 'entry #',
  },
  ar: {
    title: 'التحقق من ملف Fairmark',
    intro: 'ضع هنا ملف ‎.zip الخاص بالملف. كل شيء يتم على هذا الحاسوب: لا يُرسل أي شيء.',
    drop: 'ضع الملف (‎.zip) هنا أو انقر لاختياره',
    reading: 'جارٍ القراءة…',
    ok: 'الملف سليم',
    okText: 'السجل كامل، وكل مدخل مرتبط بسابقه، والتوقيع وجميع الملفات مطابقة.',
    bad: 'الملف معدَّل أو ناقص',
    badText: 'فشل تحقق واحد على الأقل. التفاصيل أدناه تحدد الملف أو المدخل المعني.',
    compare: 'قارن مع التقرير المطبوع ووثائق الزيارة:',
    fingerprint: 'بصمة المفتاح',
    head: 'رمز آخر مدخل',
    entries: 'مدخلات السجل',
    period: 'الفترة',
    generated: 'تاريخ الإنشاء',
    checkpoints: 'نقاط تحقق موقعة',
    anchors: 'إرساءات مسجلة',
    clock: 'اختلالات الساعة',
    evidence: 'ملفات الإثبات المتحقق منها',
    notIncluded: 'مشار إليها وغير مضمنة',
    another: 'التحقق من ملف آخر',
    unzip: 'هذا الملف ليس ZIP مقروءا.',
    honest: 'السجل غير قابل للتزوير بعد إرسائه: قارن رمز آخر مدخل مع الرمز المدوَّن في زيارة سابقة أو في دفتر النصوص الورقي.',
    check: {
      manifest: 'بيان الملف',
      files: 'الملفات مطابقة للموقَّعة',
      signature: 'توقيع الأستاذ',
      chain: 'سلسلة السجل (لا مدخل معدل أو محذوف أو مضاف)',
      head: 'آخر مدخل = المدخل الموقَّع',
      key: 'مفتاح التوقيع مسجل في السجل',
      checkpoints: 'نقاط التحقق اليومية',
      evidence: 'ملفات الإثبات',
    },
    reason: {
      manifest_missing: 'manifest.json غير موجود',
      manifest_invalid: 'manifest.json غير مقروء',
      file_changed: 'ملف معدل',
      file_missing: 'ملف ناقص',
      file_unlisted: 'ملف مضاف',
      bad_signature: 'توقيع غير صالح',
      log_unreadable: 'السجل غير مقروء',
      log_missing: 'السجل غير موجود',
      seq_gap: 'مدخل ناقص',
      prev_mismatch: 'رابط مكسور',
      hash_mismatch: 'محتوى معدل',
      mono_regression: 'العداد رجع إلى الوراء',
      head_mismatch: 'السجل لا ينتهي بالمدخل الموقَّع',
      key_not_in_log: 'مفتاح غير معروف في السجل',
      bad_checkpoint: 'توقيع نقطة تحقق غير صالح',
      evidence_mismatch: 'إثبات معدل أو دخيل',
    },
    entry: 'المدخل رقم ',
  },
} as const;

type Messages = (typeof M)[Lang];
const initial = (): Lang => {
  const n = (navigator.language || 'fr').slice(0, 2);
  return n === 'ar' || n === 'en' ? n : 'fr';
};
let lang: Lang = initial();
let verdict: DossierVerdict | null = null;
let error: string | null = null;
let busy = false;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const app = document.getElementById('app')!;

function checkLine(t: Messages, c: Check): string {
  const what = t.check[c.id];
  const reason = c.reason ? (t.reason as Record<string, string>)[c.reason] ?? c.reason : '';
  const where = c.path ? ` — <code dir="ltr">${esc(c.path)}</code>` : c.seq !== undefined ? ` — ${t.entry}${esc(String(c.seq))}` : '';
  return `<li class="${c.ok ? 'ok' : 'bad'}"><span class="mark" aria-hidden="true">${c.ok ? '✓' : '✗'}</span><span>${esc(what)}${c.ok ? '' : `${lang === 'fr' ? ' : ' : ': '}<strong>${esc(reason)}</strong>${where}`}</span></li>`;
}

function render() {
  const t = M[lang];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title = `Fairmark · ${t.title}`;
  const langs = (['fr', 'ar', 'en'] as const).map((l) => `<button class="lang${l === lang ? ' on' : ''}" data-lang="${l}">${{ fr: 'Français', ar: 'العربية', en: 'English' }[l]}</button>`).join('');
  let body = '';
  if (!verdict) {
    body = `<p class="intro">${t.intro}</p>
      <label class="drop" id="drop"><input type="file" accept=".zip,application/zip" id="file" hidden />${busy ? t.reading : t.drop}</label>
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}`;
  } else {
    const v = verdict;
    const m = v.manifest;
    const fmt = (s: string | null) => esc(s ? new Date(s).toLocaleString(lang === 'ar' ? 'ar-MA' : lang) : '—');
    body = `<section class="verdict ${v.ok ? 'ok' : 'bad'}" role="status">
        <h2>${v.ok ? '✓ ' + t.ok : '✗ ' + t.bad}</h2>
        <p>${v.ok ? t.okText : t.badText}</p>
      </section>
      <ul class="checks">${v.checks.map((c) => checkLine(t, c)).join('')}</ul>
      ${
        m
          ? `<h3>${t.compare}</h3>
      <dl>
        <dt>${t.fingerprint}</dt><dd><code dir="ltr">${esc(String(m.fingerprint ?? ''))}</code></dd>
        <dt>${t.head}</dt><dd><code dir="ltr">${esc(String(m.head?.code ?? ''))}</code> (${t.entry}${esc(String(m.head?.seq ?? ''))})</dd>
        <dt>${t.period}</dt><dd dir="ltr">${esc(String(m.scope?.from ?? ''))} → ${esc(String(m.scope?.to ?? ''))} · ${esc(Array.isArray(m.scope?.classes) ? m.scope.classes.join(', ') : '')}</dd>
        <dt>${t.generated}</dt><dd>${fmt(m.generatedAt)}</dd>
        <dt>${t.entries}</dt><dd>${esc(String(v.entries))} (${fmt(v.firstAt)} → ${fmt(v.lastAt)})</dd>
        <dt>${t.checkpoints}</dt><dd>${esc(String(v.checkpoints.length))}${v.checkpoints.some((c) => !c.ok) ? ' ✗' : ''}</dd>
        <dt>${t.anchors}</dt><dd>${v.anchors.length ? v.anchors.map((a) => `<code dir="ltr">${esc(a.code)}</code> (${esc(a.kind)}, ${fmt(a.at)})`).join('<br>') : '—'}</dd>
        <dt>${t.clock}</dt><dd>${esc(String(v.clockAnomalies))}</dd>
        <dt>${t.evidence}</dt><dd>${esc(String(v.evidence.checked))}${v.evidence.referencedNotIncluded ? ` · ${esc(String(v.evidence.referencedNotIncluded))} ${t.notIncluded}` : ''}</dd>
      </dl>`
          : ''
      }
      <p class="honest">${t.honest}</p>
      <button class="again" id="again">${t.another}</button>`;
  }
  app.innerHTML = `<header><h1>${t.title}</h1><nav>${langs}</nav></header><main>${body}</main>`;
  wire();
}

const MAX_ZIP_ENTRIES = 10_000;
const MAX_ZIP_BYTES = 250 * 1024 * 1024;

async function open(file: File) {
  busy = true;
  error = null;
  render();
  try {
    if (file.size > MAX_ZIP_BYTES) throw new Error('too large');
    let count = 0;
    let total = 0;
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter(info) {
        count++;
        total += info.originalSize;
        if (count > MAX_ZIP_ENTRIES || total > MAX_ZIP_BYTES) throw new Error('zip limit');
        return true;
      },
    });
    // a ZIP of the folder may wrap everything in one common top-level folder
    const keys = Object.keys(files).filter((p) => !p.endsWith('/'));
    const first = keys[0]?.includes('/') ? keys[0].split('/')[0] + '/' : '';
    const prefix = first && keys.every((p) => p.startsWith(first)) ? first : '';
    const flat: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
    for (const [p, b] of Object.entries(files)) if (!p.endsWith('/')) flat[prefix ? p.slice(prefix.length) : p] = b;
    verdict = verifyDossier(flat);
  } catch {
    error = M[lang].unzip;
  } finally {
    busy = false;
    render();
  }
}

function wire() {
  for (const b of app.querySelectorAll<HTMLButtonElement>('[data-lang]'))
    b.onclick = () => {
      lang = b.dataset.lang as Lang;
      render();
    };
  const input = app.querySelector<HTMLInputElement>('#file');
  if (input) input.onchange = () => input.files?.[0] && void open(input.files[0]);
  const drop = app.querySelector<HTMLElement>('#drop');
  if (drop) {
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add('over');
    };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const f = e.dataTransfer?.files[0];
      if (f) void open(f);
    };
  }
  const again = app.querySelector<HTMLButtonElement>('#again');
  if (again)
    again.onclick = () => {
      verdict = null;
      render();
    };
}

render();
