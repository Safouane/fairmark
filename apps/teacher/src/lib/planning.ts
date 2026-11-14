import { classCoverage, getProgression, listCurriculum, type CurriculumNode, type Store } from '@fairmark/db';
import { localIsoDate, type IsoDate } from '@fairmark/core/planning';

export interface LessonOption {
  nodeId: string;
  title: string;
  code: string | null;
}

export interface ClassContext {
  suggestion: { nodeId: string; title: string; continuing: boolean } | null;
  lessons: LessonOption[];
}

/** Today's date on this PC, as the school sees it. */
export const todayIso = (): IsoDate => localIsoDate(Date.now());

function allLessons(tree: CurriculumNode[]): LessonOption[] {
  const out: LessonOption[] = [];
  const walk = (nodes: CurriculumNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'lesson') out.push({ nodeId: n.id, title: n.title, code: n.code });
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

/** For each class: the lesson its next session should cover, and the lessons to pick from. */
export async function classContexts(db: Store, classIds: string[], today: IsoDate): Promise<Map<string, ClassContext>> {
  const out = new Map<string, ClassContext>();
  let fallback: LessonOption[] | null = null;
  for (const id of new Set(classIds)) {
    const prog = await getProgression(db, id);
    let lessons: LessonOption[] = prog.lessons.map((l) => ({ nodeId: l.nodeId, title: l.title, code: l.code }));
    if (!lessons.length) lessons = fallback ??= allLessons(await listCurriculum(db));
    const cov = prog.lessons.some((l) => l.week) ? await classCoverage(db, id, today) : null;
    out.set(id, { suggestion: cov?.next ? { nodeId: cov.next.nodeId, title: cov.next.title, continuing: cov.next.continuing } : null, lessons });
  }
  return out;
}
