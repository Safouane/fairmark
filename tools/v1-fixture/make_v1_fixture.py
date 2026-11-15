"""Build a small but realistic ExamForger v1 database with v1's own code, for the Fairmark importer tests.

Usage (in a venv with ExamForger v1's requirements):
    python make_v1_fixture.py <path-to-v1-checkout> <output-folder>

It deletes and recreates db.sqlite3 and media/ in the v1 checkout, fills them through v1's models
and views (result files are ingested by v1's results page, a grade is changed through v1's override
page), then copies db.sqlite3 and media/ to <output-folder>.
"""
import io, json, os, shutil, sys
from pathlib import Path

REPO = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
sys.path.insert(0, str(REPO))
os.chdir(REPO)
os.environ["DJANGO_SETTINGS_MODULE"] = "teacher_station.settings"
for p in (REPO / "db.sqlite3", REPO / "media"):
    if p.is_dir():
        shutil.rmtree(p)
    elif p.exists():
        p.unlink()

import django
django.setup()
from django.conf import settings
settings.ALLOWED_HOSTS = ["*"]
from django.core.management import call_command
call_command("migrate", verbosity=0)

from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client
from django.urls import reverse
from PIL import Image
from exam_manager.models import Exam, Question, QuestionBank, QuestionOption, Student, StudentResult

bank = QuestionBank.objects.create(name="Maths TC", description="Banque de démonstration")
bank_ar = QuestionBank.objects.create(name="العربية", description="")

def q(content, qtype, points, options=(), bank=bank, **kw):
    question = Question.objects.create(bank=bank, content=content, question_type=qtype, points=points, **kw)
    ids = []
    for o in options:
        text, correct, match = (o + ("",))[:3] if len(o) == 2 else o
        ids.append(QuestionOption.objects.create(question=question, text=text, is_correct=correct, match_text=match).id)
    return question, ids

q1, o1 = q("<p>Soit $f(x)=x^2$. Combien vaut $f(3)$ ?</p>", "MCQ_SINGLE", 2, [("9", True), ("6", False), ("3", False)])
q2, o2 = q("<p>Quels nombres sont pairs ?</p>", "MCQ_MULTI", 3, [("2", True), ("4", True), ("7", False)])
q3, o3 = q("<p>La dérivée de \\(x^2\\) est \\(2x\\).</p>", "TRUE_FALSE", 1, [("Vrai", True), ("Faux", False)])
q4, o4 = q("<p>Associer chaque pays à sa capitale.</p>", "MATCHING", 3, [("Maroc", False, "Rabat"), ("France", False, "Paris"), ("Espagne", False, "Madrid")])
q5, _ = q("<p>Le [chat] dort sur le [tapis] pendant la [nuit].</p>", "DRAG_DROP", 3)
q6, _ = q("<p>Étudier les variations de la fonction :</p><p>\\[f(x)=x^2-3x+2\\]</p>", "SHORT_ANSWER", 4,
          model_answer="f'(x) = 2x - 3 ; f décroît puis croît ; minimum en 1,5.", rubric="Dérivée, sens de variation, minimum.")
buf = io.BytesIO()
Image.new("RGB", (40, 24), (15, 76, 92)).save(buf, format="PNG")
q6.image.save("courbe.png", ContentFile(buf.getvalue()), save=True)
q7, _ = q("<p>اشرح معنى الاشتقاق مع مثال.</p>", "ESSAY", 4, bank=bank_ar, model_answer="الاشتقاق هو حساب معدل التغير.")
q8, _ = q("<p>Question sans bonne réponse</p>", "MCQ_SINGLE", 1, [("a", False), ("b", False)])

for cls, names in {"TC-3": ["Alaoui Nadia", "Benali Omar", "Tazi Salma", "EL AMRANI Yasmine"], "TC-4": ["Idrissi Hamza", "Fassi Nour"]}.items():
    for i, full in enumerate(names, 1):
        last, first = full.rsplit(" ", 1)
        Student.objects.create(full_name=full, student_id=f"{cls}_{last}_{first}".replace(" ", ""), class_name=cls, order_number=i)

exam = Exam.objects.create(title="Contrôle 1 — Fonctions", mode="HYBRID", duration_minutes=55, allow_pair_programming=True, is_published=True, view_mode="SCROLL")
exam.questions.set([q1, q2, q3, q4, q5, q6, q7])
exam.question_order = ",".join(str(x.id) for x in [q2, q1, q3, q4, q5, q6, q7])
exam.save()
draft = Exam.objects.create(title="Brouillon", mode="BLIND", duration_minutes=30)
draft.questions.set([q1, q3, q8])

def student(full):
    s = Student.objects.get(full_name=full)
    return f"{s.full_name} ({s.student_id})"

def payload(students, answers, duration=1500, events=0):
    return {
        "student": students[0], "students": students, "timestamp": "2026-03-10T09:00:00Z", "exam": exam.title,
        "version_uuid": str(exam.version_uuid), "version_signature": exam.get_version_signature(),
        "answers": answers, "suspicious_events": [{"type": "blur"}] * events,
        "meta": {"duration": duration, "focus_lost_count": events}, "auto_grade": None,
    }

files = [
    payload([student("Alaoui Nadia")], {
        str(q1.id): str(o1[0]), str(q2.id): [str(o2[0]), str(o2[1])], str(q3.id): str(o3[0]),
        str(q4.id): {str(o4[0]): "Rabat", str(o4[1]): "Paris", str(o4[2]): "Madrid"},
        str(q5.id): {"0": "chat", "1": "tapis", "2": "nuit"},
        str(q6.id): "f'(x)=2x-3, f décroît avant 1,5 puis croît ; minimum en 1,5.", str(q7.id): "معدل التغير اللحظي",
    }, events=1),
    payload([student("Benali Omar"), student("Tazi Salma")], {  # pair work
        str(q1.id): str(o1[1]), str(q2.id): [str(o2[0])], str(q3.id): str(o3[1]),
        str(q4.id): {str(o4[0]): "Rabat", str(o4[1]): "Madrid"}, str(q5.id): {"0": "Chat", "1": "tapis"},
        str(q6.id): "La dérivée est 2x-3.",
    }, duration=2400, events=3),
    payload([student("EL AMRANI Yasmine")], {str(q1.id): str(o1[0]), str(q2.id): [str(o2[0]), str(o2[1]), str(o2[2])]}, duration=900),
    payload(["Inconnu Total"], {str(q1.id): str(o1[2])}, duration=600),  # legacy file, name not in the roster
]
client = Client()
url = reverse("exam_results", kwargs={"exam_id": exam.id})
uploads = [SimpleUploadedFile(f"r{i}.json", json.dumps(p, ensure_ascii=False).encode("utf-8"), content_type="application/json") for i, p in enumerate(files)]
resp = client.post(url, {"result_files": uploads})
assert resp.status_code in (200, 302), resp.status_code

# AI grades as v1's grading page stores them (the model is not needed to build the fixture)
from exam_manager.views import calculate_deterministic_score
for r in StudentResult.objects.filter(exam=exam):
    data = json.loads(r.submission_data)
    ans = data.get("answers", {})
    ai = {}
    if str(q6.id) in ans:
        ai[str(q6.id)] = {"raw_response": "Bonne démarche.", "score_10": 7.5, "points_awarded": 3.0, "metrics": None}
    if str(q7.id) in ans:
        ai[str(q7.id)] = {"raw_response": "إجابة مختصرة.", "score_10": 5, "points_awarded": 2.0, "metrics": None}
    data["ai_grades"] = ai
    score = calculate_deterministic_score(exam, data) + sum(g["points_awarded"] for g in ai.values())
    data.setdefault("auto_grade", {})["score"] = score
    r.submission_data = json.dumps(data, ensure_ascii=False)
    r.score = score
    r.score_percentage = round(score / r.total_score * 100) if r.total_score else 0
    r.save()

# the teacher changes one grade through v1's override page
alaoui = StudentResult.objects.get(exam=exam, student_name__startswith="Alaoui")
client.post(reverse("result_update_score", kwargs={"result_id": alaoui.id}), {"question_id": str(q6.id), "new_score": "4"})

OUT.mkdir(parents=True, exist_ok=True)
for p in (OUT / "db.sqlite3", OUT / "media"):
    if p.is_dir():
        shutil.rmtree(p)
    elif p.exists():
        p.unlink()
shutil.copy(REPO / "db.sqlite3", OUT / "db.sqlite3")
shutil.copytree(REPO / "media", OUT / "media")
summary = {r.student_name: r.score for r in StudentResult.objects.order_by("id")}
(OUT / "expected.json").write_text(json.dumps({"results": summary, "questions": Question.objects.count(), "students": Student.objects.count()}, ensure_ascii=False, indent=1), encoding="utf-8")
print(json.dumps(summary, ensure_ascii=False, indent=1))
