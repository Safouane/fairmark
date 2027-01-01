import { describe, expect, it } from 'vitest';
import {
  addWeeks,
  defaultYear,
  distribute,
  isoWeek,
  isBreakWeek,
  localIsoDate,
  occurrences,
  schoolWeekNumber,
  schoolWeekToIso,
  weekday,
  weekMonday,
  weeksBetween,
} from './calendar.ts';
import { coverage, groupMean, nextLesson, parseProgression, suggestGroups } from './coverage.ts';

// 2026-2027 Moroccan-style calendar: start 7 Sept, autumn break 26 Oct – 1 Nov.
const yearStart = '2026-09-07';
const breaks = [{ start: '2026-10-26', end: '2026-11-01' }];

describe('calendar', () => {
  it('computes ISO weeks and Mondays, across year ends', () => {
    expect(isoWeek('2026-11-14')).toBe('2026-W46');
    expect(isoWeek('2027-01-01')).toBe('2026-W53');
    expect(isoWeek('2025-12-29')).toBe('2026-W01');
    expect(weekMonday('2026-W46')).toBe('2026-11-09');
    expect(weekMonday('2026-W01')).toBe('2025-12-29');
    expect(weekday('2026-11-14')).toBe(6);
    expect(addWeeks('2026-W52', 2)).toBe('2027-W01');
    expect(weeksBetween('2026-W46', '2026-W44')).toBe(-2);
  });

  it('numbers school weeks without holiday weeks, both ways', () => {
    expect(schoolWeekNumber(yearStart, '2026-W37', breaks)).toBe(1);
    expect(isBreakWeek('2026-W44', breaks)).toBe(true);
    expect(schoolWeekNumber(yearStart, '2026-W44', breaks)).toBeNull();
    expect(schoolWeekNumber(yearStart, '2026-W45', breaks)).toBe(8);
    expect(schoolWeekToIso(yearStart, 8, breaks)).toBe('2026-W45');
    expect(schoolWeekToIso(yearStart, 7, breaks)).toBe('2026-W43');
  });

  it('generates timetable occurrences, skipping breaks', () => {
    const slots = [
      { id: 'a', classId: 'c1', weekday: 1, start: '08:30', end: '10:30' },
      { id: 'b', classId: 'c2', weekday: 1, start: '10:30', end: '12:30' },
      { id: 'c', classId: 'c1', weekday: 4, start: '14:30', end: '16:30' },
    ];
    const occ = occurrences(slots, '2026-10-19', '2026-11-05', breaks);
    expect(occ.map((o) => `${o.date} ${o.slotId}`)).toEqual(['2026-10-19 a', '2026-10-19 b', '2026-10-22 c', '2026-11-02 a', '2026-11-02 b', '2026-11-05 c']);
    expect(occ[0]!.period).toBe('08:30–10:30');
  });

  it('spreads lessons over school weeks and picks a default year', () => {
    expect(distribute(3, { yearStart, breaks, from: 7, weeks: [1, 2, 1] })).toEqual(['2026-W43', '2026-W45', '2026-W47']);
    expect(defaultYear('2026-11-14')).toEqual({ start: '2026-09-01', end: '2027-06-30' });
    expect(defaultYear('2027-03-02')).toEqual({ start: '2026-09-01', end: '2027-06-30' });
    expect(localIsoDate(Date.parse('2026-11-14T23:30:00Z'), 'Etc/GMT-1')).toBe('2026-11-15');
    expect(localIsoDate(Date.parse('2026-07-14T23:30:00Z'), 'Africa/Casablanca')).toBe('2026-07-15');
  });
});

describe('coverage', () => {
  const plan = [
    { nodeId: 'L1', week: '2026-W37', order: 0 },
    { nodeId: 'L2', week: '2026-W39', order: 1 },
    { nodeId: 'L3', week: '2026-W41', order: 2 },
    { nodeId: 'L4', week: '2026-W46', order: 3 },
    { nodeId: 'L5', week: '2026-W50', order: 4 },
  ];

  it('compares planned and actual, lesson by lesson', () => {
    const c = coverage(plan, [{ nodeId: 'L1', sessions: 3, done: true }, { nodeId: 'L2', sessions: 2, done: false }, { nodeId: 'L5', sessions: 1, done: true }], '2026-W46');
    expect(c).toMatchObject({ total: 5, done: 2, started: 1, plannedToDate: 4, behind: ['L2', 'L3', 'L4'], ahead: ['L5'], ratio: 0.4, expected: 0.8 });
  });

  it('suggests continuing the lesson in progress, else the next one', () => {
    expect(nextLesson(plan, [{ nodeId: 'L1', sessions: 3, done: true }, { nodeId: 'L2', sessions: 1, done: false }])).toEqual({ nodeId: 'L2', continuing: true });
    expect(nextLesson(plan, [{ nodeId: 'L1', sessions: 3, done: true }])).toEqual({ nodeId: 'L2', continuing: false });
    expect(nextLesson(plan, plan.map((p) => ({ nodeId: p.nodeId, sessions: 1, done: true })))).toBeNull();
  });

  it('imports a progression from a spreadsheet by code or title', () => {
    const lessons = [
      { id: 'L1', code: 'AN.1', title: 'Généralités sur les fonctions' },
      { id: 'L2', code: null, title: 'Dérivation' },
      { id: 'L3', code: null, title: 'Limites' },
    ];
    const sheets = [
      {
        name: 'Progression',
        rows: [
          ['Semaine', 'Leçon', 'Remarque'],
          ['S1', 'AN.1', null],
          [3, 'derivation', 'TP'],
          ['Semaine 5', 'Probabilités', null],
          ['الأسبوع 7', 'Limites', null],
        ],
      },
    ];
    expect(parseProgression(sheets as never, lessons)).toEqual({ rows: [{ nodeId: 'L1', week: 1 }, { nodeId: 'L2', week: 3 }, { nodeId: 'L3', week: 7 }], unmatched: ['Probabilités'] });
  });
});

describe('support groups', () => {
  it('suggests groups of struggling students not already helped', () => {
    const results = [
      { examVersionId: 'v', examTitle: 'Contrôle 2', objectiveId: 'o1', perStudent: ['a', 'b', 'c', 'd'].map((s, i) => ({ studentId: s, ratio: [0.2, 0.4, 0.3, 0.9][i]! })) },
      { examVersionId: 'v', examTitle: 'Contrôle 2', objectiveId: 'o2', perStudent: ['a', 'b', 'c'].map((s) => ({ studentId: s, ratio: 0.1 })) },
    ];
    const s = suggestGroups(results);
    // same group size: the weaker group first
    expect(s.map((g) => [g.objectiveId, g.studentIds, g.mean])).toEqual([
      ['o2', ['a', 'b', 'c'], 0.1],
      ['o1', ['a', 'b', 'c'], 0.3],
    ]);
    expect(suggestGroups(results, { alreadyHelped: (o, st) => o === 'o2' && st === 'a' }).map((g) => g.objectiveId)).toEqual(['o1']);
  });

  it('averages a group, per student first', () => {
    expect(groupMean([{ studentId: 'a', ratio: 0.2 }, { studentId: 'a', ratio: 0.4 }, { studentId: 'b', ratio: 0.9 }, { studentId: 'z', ratio: 0 }], ['a', 'b'])).toEqual({ mean: 0.6, n: 2 });
    expect(groupMean([], ['a'])).toEqual({ mean: null, n: 0 });
  });
});
