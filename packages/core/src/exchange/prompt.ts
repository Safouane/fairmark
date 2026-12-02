import type { Lang } from '../schema/exam.ts';
import { QUESTION_FILE_FORMAT } from './convert.ts';

/**
 * Instructions the teacher pastes into any AI chat (ChatGPT, Claude, Gemini…) before asking for
 * questions. The example is the same in every language; the explanations are in the teacher's.
 */
const EXAMPLE = `{
  "format": "${QUESTION_FILE_FORMAT}",
  "language": "fr",
  "bank": "Dérivation – 2BAC",
  "questions": [
    {
      "type": "single",
      "text": "Quelle est la dérivée de $f(x)=x^2$ ?",
      "options": [
        { "text": "$2x$", "correct": true },
        { "text": "$x$", "correct": false },
        { "text": "$x^2$", "correct": false },
        { "text": "$2$", "correct": false }
      ],
      "points": 1,
      "difficulty": "easy",
      "objectives": ["AN.2.2"]
    },
    {
      "type": "multi",
      "text": "Quels nombres sont premiers ?",
      "options": [
        { "text": "2", "correct": true },
        { "text": "9", "correct": false },
        { "text": "11", "correct": true },
        { "text": "15", "correct": false }
      ]
    },
    { "type": "truefalse", "text": "$\\\\sqrt{2}$ est un nombre rationnel.", "answer": false },
    {
      "type": "matching",
      "text": "Associez chaque fonction à sa dérivée.",
      "pairs": [["$\\\\sin x$", "$\\\\cos x$"], ["$e^x$", "$e^x$"], ["$\\\\ln x$", "$\\\\frac{1}{x}$"]]
    },
    {
      "type": "blanks",
      "text": "La capitale du Maroc est {{Rabat}} et sa plus grande ville est {{Casablanca|Casa}}."
    },
    {
      "type": "short",
      "text": "Montrez que $f(x)=x^2$ est croissante sur $[0;+\\\\infty[$.",
      "image": "fig1.png",
      "criteria": [
        { "description": "Calcule correctement $f'(x)=2x$", "points": 1 },
        { "description": "Étudie le signe de $f'$ sur $[0;+\\\\infty[$", "points": 1 },
        { "description": "Conclut que $f$ est croissante", "points": 1 }
      ],
      "modelAnswer": "$f'(x)=2x \\\\geq 0$ sur $[0;+\\\\infty[$, donc $f$ est croissante."
    }
  ],
  "exam": { "title": "Contrôle n°2 – Dérivation", "durationMin": 55 }
}`;

interface PromptText {
  intro: string;
  rules: string[];
  objectivesHeader: string;
  outro: string;
}

const TEXT: Record<Lang, PromptText> = {
  fr: {
    intro: `Tu prépares des questions d’évaluation pour Fairmark, une application utilisée par un enseignant. Réponds UNIQUEMENT par un fichier JSON valide (un seul bloc \`\`\`json), sans texte avant ni après, au format « ${QUESTION_FILE_FORMAT} » décrit ci-dessous.`,
    rules: [
      'Types possibles : "single" (une seule bonne réponse), "multi" (plusieurs bonnes réponses), "truefalse", "matching" (paires à associer), "blanks" (texte à trous), "short" (réponse courte rédigée), "essay" (rédaction longue), "code" (programmation, avec "language").',
      '"single" et "multi" : 2 à 12 options, chacune { "text": …, "correct": true/false }. Exactement une option correcte pour "single", au moins une pour "multi". Ne donne jamais la bonne réponse par un numéro.',
      '"truefalse" : "answer": true ou false.',
      '"matching" : "pairs": 2 à 12 paires [gauche, droite].',
      '"blanks" : chaque trou s’écrit {{réponse}} dans le texte ; plusieurs réponses acceptées : {{Casablanca|Casa}}. Option : "wordbank": true et "distractors": [mots faux].',
      '"short", "essay", "code" : "criteria", la liste des critères de correction, chacun { "description", "points" } ; une IA corrigera critère par critère, donc chaque critère doit être vérifiable dans la copie. Ajoute "modelAnswer" (réponse modèle).',
      'Champs facultatifs pour toutes les questions : "points" (par défaut 1, ou le total des critères), "difficulty" ("easy", "medium", "hard"), "objectives" (codes des objectifs), "image" (nom d’un fichier image que l’enseignant fournira, par exemple "fig1.png").',
      'Formules : LaTeX entre $…$ dans une phrase, $$…$$ sur une ligne seule. Dans le JSON, CHAQUE barre oblique inverse doit être doublée : écris "\\\\frac", "\\\\sqrt", "\\\\times", jamais "\\frac". Pour un vrai signe dollar, écris \\\\$.',
      'Mise en forme permise dans les textes : **gras**, *italique*, `code`, une ligne par paragraphe, listes avec « - ». Pas de HTML.',
      'Pour une figure simple (graphe, triangle, schéma), tu peux mettre un dessin SVG complet dans "svg" au lieu de "image". Sinon, n’invente pas d’image : écris "image" seulement si l’enseignant t’a dit qu’il fournira ce fichier.',
      '"exam" (facultatif) : { "title", "durationMin" } si l’enseignant veut un examen prêt à vérifier avec ces questions, dans l’ordre.',
      'Plusieurs examens (sujets A, B…) : donne à chaque question une "key" unique (par exemple "Q01"), puis "exams": [{ "title", "durationMin", "series", "items": [{ "key", "points" }] }] ; les sujets d’un même contrôle partagent la même "series".',
      'Rédige les questions dans la langue demandée par l’enseignant et indique-la dans "language" ("fr", "ar" ou "en").',
    ],
    objectivesHeader: 'Objectifs du programme de l’enseignant (utilise ces codes dans "objectives") :',
    outro: 'Exemple complet :',
  },
  en: {
    intro: `You are preparing assessment questions for Fairmark, an app a teacher uses. Answer ONLY with a valid JSON file (a single \`\`\`json block), with no text before or after, in the "${QUESTION_FILE_FORMAT}" format described below.`,
    rules: [
      'Types: "single" (one correct answer), "multi" (several correct answers), "truefalse", "matching" (pairs to match), "blanks" (fill in the blanks), "short" (short written answer), "essay" (long written answer), "code" (programming, with "language").',
      '"single" and "multi": 2 to 12 options, each { "text": …, "correct": true/false }. Exactly one correct option for "single", at least one for "multi". Never give the answer as a number.',
      '"truefalse": "answer": true or false.',
      '"matching": "pairs": 2 to 12 pairs [left, right].',
      '"blanks": write each blank as {{answer}} in the text; several accepted answers: {{Casablanca|Casa}}. Optional: "wordbank": true and "distractors": [wrong words].',
      '"short", "essay", "code": "criteria", the grading criteria, each { "description", "points" }; an AI will grade criterion by criterion, so each criterion must be checkable in the student\'s answer. Add "modelAnswer".',
      'Optional fields for every question: "points" (default 1, or the criteria total), "difficulty" ("easy", "medium", "hard"), "objectives" (objective codes), "image" (name of an image file the teacher will provide, e.g. "fig1.png").',
      'Formulas: LaTeX between $…$ inside a sentence, $$…$$ on a line of its own. In JSON, EVERY backslash must be doubled: write "\\\\frac", "\\\\sqrt", "\\\\times", never "\\frac". For a real dollar sign, write \\\\$.',
      'Formatting allowed in texts: **bold**, *italic*, `code`, one line per paragraph, lists with "- ". No HTML.',
      'For a simple figure (graph, triangle, diagram) you may put a complete SVG drawing in "svg" instead of "image". Otherwise do not invent images: only write "image" if the teacher said they will provide that file.',
      '"exam" (optional): { "title", "durationMin" } when the teacher wants an exam ready to check with these questions, in order.',
      'Several exams (papers A, B…): give each question a unique "key" (e.g. "Q01"), then "exams": [{ "title", "durationMin", "series", "items": [{ "key", "points" }] }]; the papers of one test share the same "series".',
      'Write the questions in the language the teacher asks for and give it in "language" ("fr", "ar" or "en").',
    ],
    objectivesHeader: 'The teacher\'s curriculum objectives (use these codes in "objectives"):',
    outro: 'Complete example:',
  },
  ar: {
    intro: `أنت تُعدّ أسئلة تقويم لتطبيق Fairmark الذي يستعمله أستاذ. أجب فقط بملف JSON صالح (كتلة \`\`\`json واحدة)، دون أي نص قبله أو بعده، بالصيغة « ${QUESTION_FILE_FORMAT} » الموضحة أدناه.`,
    rules: [
      'الأنواع: "single" (جواب صحيح واحد)، "multi" (عدة أجوبة صحيحة)، "truefalse"، "matching" (أزواج للربط)، "blanks" (ملء الفراغات)، "short" (جواب قصير محرر)، "essay" (تحرير طويل)، "code" (برمجة، مع "language").',
      '"single" و"multi": من 2 إلى 12 اختيارًا، كل اختيار { "text": …, "correct": true/false }. اختيار صحيح واحد بالضبط لـ"single"، واحد على الأقل لـ"multi". لا تعطِ الجواب الصحيح برقم أبدًا.',
      '"truefalse": "answer": true أو false.',
      '"matching": "pairs": من 2 إلى 12 زوجًا [الطرف الأول، الطرف الثاني].',
      '"blanks": يُكتب كل فراغ {{الجواب}} داخل النص؛ عدة أجوبة مقبولة: {{الدار البيضاء|كازا}}. اختياري: "wordbank": true و"distractors": [كلمات خاطئة].',
      '"short" و"essay" و"code": "criteria" أي معايير التصحيح، كل معيار { "description", "points" }؛ سيصحح ذكاء اصطناعي معيارًا بمعيار، لذا يجب أن يكون كل معيار قابلًا للتحقق في ورقة التلميذ. أضف "modelAnswer" (جواب نموذجي).',
      'حقول اختيارية لكل سؤال: "points" (افتراضيًا 1، أو مجموع المعايير)، "difficulty" ("easy" أو "medium" أو "hard")، "objectives" (رموز الأهداف)، "image" (اسم ملف صورة سيوفّره الأستاذ، مثل "fig1.png").',
      'الصيغ الرياضية: LaTeX بين $…$ داخل الجملة، و$$…$$ في سطر مستقل. في JSON يجب مضاعفة كل شرطة مائلة عكسية: اكتب "\\\\frac" و"\\\\sqrt" و"\\\\times"، وليس "\\frac". لعلامة الدولار الحقيقية اكتب \\\\$.',
      'التنسيق المسموح في النصوص: **غامق**، *مائل*، `code`، سطر لكل فقرة، قوائم بـ « - ». بدون HTML.',
      'لشكل بسيط (منحنى، مثلث، رسم تخطيطي) يمكنك وضع رسم SVG كامل في "svg" بدل "image". وإلا فلا تخترع صورًا: اكتب "image" فقط إذا قال الأستاذ إنه سيوفر الملف.',
      '"exam" (اختياري): { "title", "durationMin" } إذا أراد الأستاذ امتحانًا جاهزًا للمراجعة بهذه الأسئلة وبنفس الترتيب.',
      'عدة امتحانات (الموضوع أ، ب…): أعطِ كل سؤال مفتاحًا فريدًا "key" (مثل "Q01")، ثم "exams": [{ "title", "durationMin", "series", "items": [{ "key", "points" }] }]؛ مواضيع نفس الفرض تشترك في نفس "series".',
      'حرّر الأسئلة باللغة التي يطلبها الأستاذ واذكرها في "language" ("fr" أو "ar" أو "en").',
    ],
    objectivesHeader: 'أهداف المنهاج لدى الأستاذ (استعمل هذه الرموز في "objectives"):',
    outro: 'مثال كامل:',
  },
};

export function aiInstructions(lang: Lang, objectives: { code: string; title: string }[] = []): string {
  const t = TEXT[lang];
  const parts = [t.intro, '', ...t.rules.map((r) => `- ${r}`)];
  if (objectives.length) parts.push('', t.objectivesHeader, ...objectives.map((o) => `- ${o.code}: ${o.title}`));
  parts.push('', t.outro, '```json', EXAMPLE, '```', '');
  return parts.join('\n');
}
