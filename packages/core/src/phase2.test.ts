import { describe, expect, it } from 'vitest';
import { newId } from './ids.ts';
import { columnIndex, MASSAR_MAPPING, parseRoster, type Sheet } from './roster.ts';
import { decodeEntities, htmlToInline, htmlToText, inlineToHtml, snippet, toFtsQuery } from './text.ts';

describe('inline option text', () => {
  it('converts $…$ to math markup and escapes everything else', () => {
    const html = inlineToHtml('x = $\\frac{1}{2}$ <b> & co');
    expect(html).toBe('x = <span data-type="inline-math" data-latex="\\frac{1}{2}"></span> &lt;b&gt; &amp; co');
    expect(htmlToInline(html)).toBe('x = $\\frac{1}{2}$ <b> & co');
    expect(inlineToHtml('Prix : 5$')).toBe('Prix : 5$');
  });
});

describe('newId', () => {
  it('is 26 Crockford characters and sorts by creation time', () => {
    const a = newId(Date.parse('2026-11-14T08:00:00Z'));
    const b = newId(Date.parse('2026-11-14T08:00:01Z'));
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
  });
  it('stays strictly increasing within the same millisecond', () => {
    const ms = Date.parse('2026-11-14T09:00:00Z');
    const ids = Array.from({ length: 1000 }, () => newId(ms));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(1000);
  });
});

describe('htmlToText', () => {
  it('strips tags, decodes entities and keeps math source', () => {
    const html =
      '<p>R&eacute;soudre <span data-type="inline-math" data-latex="x^2 - 3x + 2 = 0"></span> dans&nbsp;&#x211D;.</p><p>Le <x-blank data-id="b1"></x-blank> dort.</p>';
    expect(htmlToText(html)).toBe('R&eacute;soudre x^2 - 3x + 2 = 0 dans ℝ. Le ___ dort.');
  });
  it('decodes named, decimal and hex entities', () => {
    expect(decodeEntities('&laquo;&#233;t&#xE9;&raquo; &amp; &lt;b&gt;')).toBe('«été» & <b>');
  });
  it('makes snippets on word boundaries', () => {
    expect(snippet('Déterminer les variations de la fonction f sur son domaine de définition', 30)).toBe('Déterminer les variations de…');
  });
});

describe('toFtsQuery', () => {
  it('ANDs prefix terms and neutralizes FTS syntax', () => {
    expect(toFtsQuery('équa second')).toBe('"équa"* "second"*');
    expect(toFtsQuery('a" OR b*')).toBe('"a"* "OR"* "b"*');
    expect(toFtsQuery('  ...  ')).toBeNull();
    expect(toFtsQuery('الدوال العددية')).toBe('"الدوال"* "العددية"*');
  });
});

describe('roster import (Massar layout)', () => {
  const header = (n: number) => Array.from({ length: n }, (_, i) => [`ligne d'en-tête ${i + 1}`, null, null, null]);
  const sheet = (name: string, rows: Sheet['rows']): Sheet => ({ name, rows: [...header(10), ...rows] });

  it('maps columns A–D from row 11, one class per sheet', () => {
    const r = parseRoster([
      sheet('TC-3', [
        [1, 'J130012345', 'El Amrani', 'Yasmine'],
        [2, 'K140023456', '  Benali ', 'Omar  Said'],
        [null, null, null, null],
        ['Total', null, null, null],
      ]),
      sheet('1BAC-2', [[1, 'J130099999', 'Tazi', 'Salma']]),
    ]);
    expect(r.classes.map((c) => [c.name, c.students.length])).toEqual([
      ['TC-3', 2],
      ['1BAC-2', 1],
    ]);
    expect(r.classes[0]!.students[1]).toEqual({ orderNumber: 2, massarCode: 'K140023456', lastName: 'Benali', firstName: 'Omar Said' });
    expect(r.warnings).toEqual([]);
  });

  it('warns about invalid or duplicate codes and imports those students without a code', () => {
    const r = parseRoster([sheet('TC-1', [[1, 'abc', 'A', 'B'], [2, 'J130012345', 'C', 'D'], [3, 'J130012345', 'E', 'F']])]);
    expect(r.classes[0]!.students.map((s) => s.massarCode)).toEqual([null, 'J130012345', null]);
    expect(r.warnings).toHaveLength(2);
  });

  it('reports empty sheets and supports custom mappings', () => {
    const r = parseRoster([{ name: 'Vide', rows: [] }]);
    expect(r.classes).toEqual([]);
    expect(r.warnings[0]).toMatch(/Vide/);
    const custom = parseRoster([{ name: 'X', rows: [['Nom', 'Prénom'], ['Alaoui', 'Nadia']] }], { ...MASSAR_MAPPING, startRow: 2, colOrder: 'C', colCode: null, colLast: 'A', colFirst: 'B' });
    expect(custom.classes[0]!.students).toEqual([{ orderNumber: null, massarCode: null, lastName: 'Alaoui', firstName: 'Nadia' }]);
  });

  it('converts column letters', () => {
    expect(columnIndex('A')).toBe(0);
    expect(columnIndex('d')).toBe(3);
    expect(columnIndex('AA')).toBe(26);
    expect(() => columnIndex('1')).toThrow();
  });
});
