"""Seed ExamForger v1 at target scale and measure hot paths (queries, time, payload size)."""
import json, os, random, sys, time, statistics
from pathlib import Path

REPO = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(REPO))
os.chdir(REPO)
os.environ["DJANGO_SETTINGS_MODULE"] = "teacher_station.settings"
db = REPO / "db.sqlite3"
if db.exists():
    db.unlink()

import django
django.setup()
from django.core.management import call_command
call_command("migrate", verbosity=0)

from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext
from django.core.files.uploadedfile import SimpleUploadedFile
from exam_manager.models import QuestionBank, Question, QuestionOption, Exam, Student, StudentResult
from exam_manager import ai_service

random.seed(42)
N_Q, N_STUDENTS, N_CLASSES, EXAM_Q = 5000, 500, 15, 40
LOREM = ("Dans un repère orthonormé, on considère la fonction $f(x)=x^2-3x+2$. "
         "Déterminer les variations de la fonction et justifier votre réponse. ")

t0 = time.perf_counter()
banks = QuestionBank.objects.bulk_create([QuestionBank(name=f"Bank {i}") for i in range(10)])
types = (["MCQ_SINGLE"] * 60 + ["MCQ_MULTI"] * 15 + ["TRUE_FALSE"] * 10 + ["MATCHING"] * 5
         + ["DRAG_DROP"] * 5 + ["SHORT_ANSWER"] * 5)
qs = []
for i in range(N_Q):
    t = random.choice(types)
    body = f"<p><strong>Q{i}.</strong> {LOREM * random.randint(1, 4)}</p>"
    if t == "DRAG_DROP":
        body = f"<p>Q{i}: Le [chat] dort sur le [tapis] pendant la [nuit].</p>"
    qs.append(Question(bank=random.choice(banks), content=body, question_type=t,
                       difficulty=random.choice(["EASY", "MEDIUM", "HARD"]), points=random.randint(1, 4),
                       model_answer="La fonction est décroissante puis croissante." if t == "SHORT_ANSWER" else "",
                       rubric="Mentionner le minimum en x=1.5" if t == "SHORT_ANSWER" else ""))
Question.objects.bulk_create(qs, batch_size=500)
qs = list(Question.objects.all())
opts = []
for q in qs:
    if q.question_type in ("MCQ_SINGLE", "MCQ_MULTI"):
        for k in range(4):
            opts.append(QuestionOption(question=q, text=f"Option {k}", is_correct=(k == 0 or (q.question_type == "MCQ_MULTI" and k == 1))))
    elif q.question_type == "TRUE_FALSE":
        opts += [QuestionOption(question=q, text="Vrai", is_correct=True), QuestionOption(question=q, text="Faux")]
    elif q.question_type == "MATCHING":
        for k in range(4):
            opts.append(QuestionOption(question=q, text=f"L{k}", match_text=f"R{k}"))
QuestionOption.objects.bulk_create(opts, batch_size=1000)
students = [Student(full_name=f"Nom{i} Prenom{i}", student_id=f"C{i % N_CLASSES}_Nom{i}_Prenom{i}",
                    class_name=f"C{i % N_CLASSES}", order_number=i // N_CLASSES + 1) for i in range(N_STUDENTS)]
Student.objects.bulk_create(students)

exam = Exam.objects.create(title="Bench Exam", is_published=True)
by_type = {}
for q in qs:
    by_type.setdefault(q.question_type, []).append(q)
picked = (random.sample(by_type["MCQ_SINGLE"], 20) + random.sample(by_type["MCQ_MULTI"], 6)
          + random.sample(by_type["TRUE_FALSE"], 5) + random.sample(by_type["MATCHING"], 2)
          + random.sample(by_type["DRAG_DROP"], 2) + random.sample(by_type["SHORT_ANSWER"], 5))
exam.questions.set(picked)
exam.save()
seed_s = time.perf_counter() - t0


def make_submission(student_label, exam):
    answers = {}
    for q in exam.questions.all().prefetch_related("options"):
        o = list(q.options.all())
        if q.question_type in ("MCQ_SINGLE", "TRUE_FALSE"):
            answers[str(q.id)] = str(random.choice(o).id)
        elif q.question_type == "MCQ_MULTI":
            answers[str(q.id)] = [str(x.id) for x in random.sample(o, 2)]
        elif q.question_type == "MATCHING":
            answers[str(q.id)] = {str(x.id): x.match_text for x in o}
        elif q.question_type == "DRAG_DROP":
            answers[str(q.id)] = {"0": "chat", "1": "tapis", "2": "jour"}
        else:
            answers[str(q.id)] = "La fonction décroît puis croît, minimum en 1.5"
    return {"student": student_label, "students": [student_label], "version_uuid": str(exam.version_uuid),
            "version_signature": exam.get_version_signature(), "answers": answers,
            "suspicious_events": [], "meta": {"duration": random.randint(600, 3600), "focus_lost_count": 0},
            "auto_grade": None}


c = Client()
rows = []


def measure(label, fn, repeat=3):
    times, nq, size = [], 0, 0
    for _ in range(repeat):
        connection.queries_log.clear()
        with CaptureQueriesContext(connection) as ctx:
            t = time.perf_counter()
            r = fn()
            times.append(time.perf_counter() - t)
        nq = len(ctx.captured_queries)
        size = len(r.content) if hasattr(r, "content") else 0
        status = r.status_code
    rows.append((label, status, nq, round(statistics.median(times) * 1000), round(size / 1024)))
    return r

# fake LLM so we measure everything except inference
ai_service.query_ollama = lambda *a, **k: '{"score": 75}'
ai_service.check_status = lambda: False

measure("GET /questions/ (5k bank)", lambda: c.get("/questions/"))
measure("GET /questions/?q=repère (search)", lambda: c.get("/questions/", {"q": "repère"}))
measure("GET exam question_picker", lambda: c.get(f"/exam/{exam.id}/add-questions/"))
measure("GET /exams/", lambda: c.get("/exams/"))
measure("GET / (dashboard)", lambda: c.get("/"))
measure("GET exam export (bundle)", lambda: c.get(f"/exam/{exam.id}/export/"))

# ingestion of 500 submissions in one upload
files = [SimpleUploadedFile(f"s{i}.json", json.dumps(make_submission(f"{s.full_name} ({s.student_id})", exam)).encode())
         for i, s in enumerate(students)]
for b in range(5):
    measure(f"POST ingest batch {b+1}/5 (100 files)", lambda b=b: c.post(f"/exam/{exam.id}/results/", {"result_files": files[b*100:(b+1)*100]}), repeat=1)
r413 = c.post(f"/exam/{exam.id}/results/", {"result_files": [SimpleUploadedFile(f"z{i}.json", b"{}") for i in range(101)]})
rows.append(("POST 101 files in one upload", r413.status_code, 0, 0, 0))
ingested = StudentResult.objects.filter(exam=exam).count()
measure("GET exam results (500)", lambda: c.get(f"/exam/{exam.id}/results/"))
rid = StudentResult.objects.filter(exam=exam).first().id
measure("GET result detail", lambda: c.get(f"/results/{rid}/detail/"))
measure("GET AI grade all (LLM mocked)", lambda: c.get(f"/exam/{exam.id}/grade-ai/"), repeat=1)

# Bug check 1: editing a published exam invalidates already-distributed packages
old_pkg = make_submission("Late Student (C0_Late_Student)", exam)
c.post(f"/exam/{exam.id}/", {"title": exam.title, "description": "", "duration": 60, "mode": exam.mode, "view_mode": "PAGINATED",
                             "publish": "on", "ai_model": exam.ai_model})  # e.g. tweak AI settings
exam.refresh_from_db()
r = c.post(f"/exam/{exam.id}/results/", {"result_files": [SimpleUploadedFile("late.json", json.dumps(old_pkg).encode())]}, follow=True)
late_ok = StudentResult.objects.filter(exam=exam, student_name__startswith="Late Student").exists()

# Bug check 2: stored XSS through a crafted student name
xss = make_submission('<img src=x onerror=alert(1)> (C0_X)', exam)
xss["version_uuid"] = str(exam.version_uuid); xss["version_signature"] = exam.get_version_signature()
c.post(f"/exam/{exam.id}/results/", {"result_files": [SimpleUploadedFile("x.json", json.dumps(xss).encode())]})
page = c.get(f"/exam/{exam.id}/results/").content.decode()
xss_raw = "<img src=x onerror=alert(1)>" in page

print(json.dumps({"seed_seconds": round(seed_s, 1), "questions": N_Q, "students": N_STUDENTS, "exam_questions": EXAM_Q,
                  "ingested": ingested, "rows": rows, "late_submission_after_edit_accepted": late_ok,
                  "xss_rendered_unescaped": xss_raw, "llm_calls_needed": ingested * 5}, ensure_ascii=False, indent=1))
