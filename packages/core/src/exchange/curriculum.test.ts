import { describe, expect, it } from 'vitest';
import { parseCurriculum, planCurriculum, type ExistingNode } from './curriculum.ts';

const counter = () => {
  let n = 0;
  return () => `new${++n}`;
};
const codes = (r: ReturnType<typeof parseCurriculum>) => r.issues.map((i) => i.code);

const FILE = [
  { code: '3APIC', kind: 'subject', parent: null, title: 'Physique-Chimie 3APIC' },
  { code: '3A-U2', kind: 'unit', parent: '3APIC', title: 'Électricité' },
  { code: '3A-U2-P04', kind: 'lesson', parent: '3A-U2', title: "La loi d'Ohm" },
  { code: '3A-U2-P04.O1', kind: 'objective', parent: '3A-U2-P04', title: 'Énoncer la loi' },
  { code: '3A-U2-P04.O2', kind: 'objective', parent: '3A-U2-P04', title: 'Calculer' },
];

describe('reading a curriculum', () => {
  it('reads entries in order, with French kind names', () => {
    const r = parseCurriculum([...FILE.slice(0, 2), { code: ' X1 ', kind: 'Leçon', parent: '3a-u2', title: '  Une   leçon ' }]);
    expect(r.issues).toEqual([]);
    expect(r.entries[2]).toEqual({ code: 'X1', kind: 'lesson', parent: '3a-u2', title: 'Une leçon' });
    expect(parseCurriculum(undefined)).toEqual({ entries: [], issues: [] });
  });

  it('reports entries it cannot use, in plain codes', () => {
    expect(codes(parseCurriculum({ code: 'A' }))).toEqual(['notList']);
    const r = parseCurriculum([
      'texte',
      { kind: 'subject', title: 'Sans code' },
      { code: 'S', kind: 'matter', title: 'x' },
      { code: 'S', kind: 'subject' },
      { code: 'S', kind: 'subject', title: 'Maths' },
      { code: 's', kind: 'subject', title: 'Encore' },
      { code: 'U-orphan', kind: 'unit', title: 'Sans parent' },
      { code: 'L', kind: 'lesson', parent: 'S', title: 'Leçon sous une matière' },
      { code: 'O', kind: 'objective', parent: 'L2', title: 'Avant son parent' },
      { code: 'L2', kind: 'lesson', parent: 'U', title: 'Plus loin' },
    ]);
    expect(codes(r)).toEqual(['entryInvalid', 'codeMissing', 'kindUnknown', 'titleMissing', 'codeDuplicate', 'parentMissing', 'parentKind', 'parentOrder']);
    expect(r.issues.find((i) => i.code === 'codeDuplicate')).toMatchObject({ index: 6, params: { code: 's', n: 5 } });
    // a parent not in the file may already be in the teacher's curriculum: decided by the plan
    expect(r.entries.map((e) => e.code)).toEqual(['S', 'L2']);
  });
});

describe('planning an import', () => {
  it('creates everything in an empty curriculum, parents first, ids allocated up front', () => {
    const { entries } = parseCurriculum(FILE);
    const plan = planCurriculum([], entries, counter());
    expect(plan.conflicts).toEqual([]);
    expect(plan.create.map((n) => [n.id, n.parentId, n.kind, n.position])).toEqual([
      ['new1', null, 'subject', 0],
      ['new2', 'new1', 'unit', 0],
      ['new3', 'new2', 'lesson', 0],
      ['new4', 'new3', 'objective', 0],
      ['new5', 'new3', 'objective', 1],
    ]);
    expect(plan.codeToId.get('3a-u2-p04.o2')).toBe('new5');
  });

  it('reuses nodes with the same code in any letter case, and offers title updates', () => {
    const existing: ExistingNode[] = [
      { id: 's', parentId: null, kind: 'subject', code: '3apic', title: 'PC 3APIC', position: 0 },
      { id: 'u', parentId: 's', kind: 'unit', code: '3A-U2', title: 'Électricité', position: 0 },
    ];
    const plan = planCurriculum(existing, parseCurriculum(FILE).entries, counter());
    expect(plan.conflicts).toEqual([]);
    expect(plan.existing).toEqual(['3APIC', '3A-U2']);
    expect(plan.rename).toEqual([{ id: 's', code: '3apic', from: 'PC 3APIC', to: 'Physique-Chimie 3APIC' }]);
    expect(plan.create.map((n) => [n.code, n.parentId])).toEqual([
      ['3A-U2-P04', 'u'],
      ['3A-U2-P04.O1', 'new1'],
      ['3A-U2-P04.O2', 'new1'],
    ]);
    expect(plan.codeToId.get('3apic')).toBe('s');
    // the same file again: nothing to create
    const all: ExistingNode[] = [...existing, ...plan.create.map((n) => ({ ...n }))];
    expect(planCurriculum(all, parseCurriculum(FILE).entries, counter()).create).toEqual([]);
  });

  it('appends new nodes after their existing siblings', () => {
    const existing: ExistingNode[] = [
      { id: 's', parentId: null, kind: 'subject', code: 'M', title: 'Maths', position: 3 },
      { id: 'u1', parentId: 's', kind: 'unit', code: null, title: 'Algèbre', position: 0 },
      { id: 'u2', parentId: 's', kind: 'unit', code: 'U9', title: 'Analyse', position: 5 },
    ];
    const plan = planCurriculum(existing, parseCurriculum([{ code: 'NEW-S', kind: 'subject', title: 'PC' }, { code: 'U10', kind: 'unit', parent: 'm', title: 'Géométrie' }, { code: 'U11', kind: 'unit', parent: 'M', title: 'Stats' }]).entries, counter());
    expect(plan.create.map((n) => [n.code, n.position])).toEqual([
      ['NEW-S', 4],
      ['U10', 6],
      ['U11', 7],
    ]);
  });

  it('a code that is another kind or elsewhere is a conflict', () => {
    const existing: ExistingNode[] = [
      { id: 's', parentId: null, kind: 'subject', code: 'M', title: 'Maths', position: 0 },
      { id: 's2', parentId: null, kind: 'subject', code: 'PC', title: 'PC', position: 1 },
      { id: 'u', parentId: 's', kind: 'unit', code: 'U1', title: 'Analyse', position: 0 },
      { id: 'o', parentId: 'u', kind: 'objective', code: 'O1', title: 'Dériver', position: 0 },
    ];
    const plan = planCurriculum(
      existing,
      parseCurriculum([
        { code: 'u1', kind: 'unit', parent: 'PC', title: 'Analyse' },
        { code: 'O1', kind: 'lesson', parent: 'U1', title: 'Dériver' },
        { code: 'X', kind: 'lesson', parent: 'NOWHERE', title: 'x' },
        { code: 'Y', kind: 'objective', parent: 'M', title: 'y' },
      ]).entries,
      counter(),
    );
    expect(plan.conflicts).toEqual([
      { code: 'u1', reason: 'parent', existing: 'M', file: 'PC' },
      { code: 'O1', reason: 'kind', existing: 'objective', file: 'lesson' },
      { code: 'X', reason: 'parentUnknown', parent: 'NOWHERE' },
      { code: 'Y', reason: 'parentKind', kind: 'objective', parent: 'M', parentKind: 'subject' },
    ]);
    expect(plan.create).toEqual([]);
  });
});
