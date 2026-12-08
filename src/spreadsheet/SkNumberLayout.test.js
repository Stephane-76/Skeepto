import {
  cellNumberLayoutItems,
  isNumberInkCut,
  layoutNumberRuns,
  numberFillText,
  numberLayoutPlainText,
  numberOverflowText,
} from './SkNumberLayout.js';

// Fixed-pitch stand-in for canvas measureText: 10px per character.
const measure = (sText) => sText.length * 10;

// "_-* #,##0_-" applied to 375360, as the engine sends it.
const kPositive = [{ s: '-' }, { f: ' ' }, '375 360', { s: '-' }];
// "\-* #,##0_-" applied to -375360.
const kNegative = ['-', { f: ' ' }, '375 360', { s: '-' }];

describe('SkNumberLayout', () => {
  test('plain text counts a blank as one space and a fill as nothing', () => {
    expect(numberLayoutPlainText(kPositive)).toBe(' 375 360 ');
    expect(numberLayoutPlainText(kNegative)).toBe('-375 360 ');
  });

  test('cell items are used only when they describe the drawn text', () => {
    expect(cellNumberLayoutItems({ f_vl: kPositive }, ' 375 360 ')).toBe(kPositive);
    expect(cellNumberLayoutItems({ f_vl: kPositive }, '375360')).toBeNull();
    expect(cellNumberLayoutItems({ f_vl: [] }, '')).toBeNull();
    expect(cellNumberLayoutItems({}, ' 375 360 ')).toBeNull();
    expect(cellNumberLayoutItems(null, '')).toBeNull();
  });

  test('a fill pins the digits to the right edge, minus the trailing blank', () => {
    const wLayout = layoutNumberRuns(kPositive, measure, 100, 300, 'left');
    // Digits are 70px wide and the trailing "_-" blank is 10px.
    expect(wLayout.runs).toEqual([{ text: '375 360', x: 220, width: 70 }]);
    // The fill spans from the end of the leading blank to the digits.
    expect(wLayout.fill).toEqual({ text: ' ', x: 110, width: 110 });
  });

  test('what precedes the fill stays at the left edge', () => {
    const wLayout = layoutNumberRuns(kNegative, measure, 100, 300, 'right');
    expect(wLayout.runs).toEqual([
      { text: '-', x: 100, width: 10 },
      { text: '375 360', x: 220, width: 70 },
    ]);
    expect(wLayout.fill).toEqual({ text: ' ', x: 110, width: 110 });
  });

  test('pieces wider than the cell fall back to the alignment, without fill', () => {
    // 90px of content in a 60px box.
    const wRight = layoutNumberRuns(kPositive, measure, 100, 160, 'right');
    expect(wRight.fill).toBeNull();
    expect(wRight.runs).toEqual([{ text: '375 360', x: 80, width: 70 }]);

    const wLeft = layoutNumberRuns(kPositive, measure, 100, 160, 'left');
    expect(wLeft.runs).toEqual([{ text: '375 360', x: 110, width: 70 }]);
  });

  test('without fill the block follows the alignment', () => {
    const wItems = ['12', { s: ')' }];
    expect(layoutNumberRuns(wItems, measure, 0, 100, 'right').runs).toEqual([
      { text: '12', x: 70, width: 20 },
    ]);
    expect(layoutNumberRuns(wItems, measure, 0, 100, 'center').runs).toEqual([
      { text: '12', x: 35, width: 20 },
    ]);
    expect(layoutNumberRuns(wItems, measure, 0, 100, 'left').runs).toEqual([
      { text: '12', x: 0, width: 20 },
    ]);
  });

  test('only the first fill is honored', () => {
    const wLayout = layoutNumberRuns(['a', { f: '.' }, 'b', { f: '-' }, 'c'], measure, 0, 100, 'right');
    expect(wLayout.fill).toEqual({ text: '.', x: 10, width: 70 });
    expect(wLayout.runs).toEqual([
      { text: 'a', x: 0, width: 10 },
      { text: 'b', x: 80, width: 10 },
      { text: 'c', x: 90, width: 10 },
    ]);
  });

  test('fill text repeats a visible glyph and is empty for a blank', () => {
    expect(numberFillText(' ', 110, measure)).toBe('');
    expect(numberFillText('.', 45, measure)).toBe('....');
    expect(numberFillText('.', 5, measure)).toBe('');
  });

  test('the layout reports the span it occupies', () => {
    // With a fill that fits, the pieces are pinned to both edges of the box.
    expect(layoutNumberRuns(kPositive, measure, 100, 300, 'left')).toMatchObject({ x: 100, width: 200 });
    // 90px of content in a 60px box: the block sticks out on the left.
    expect(layoutNumberRuns(kPositive, measure, 100, 160, 'right')).toMatchObject({ x: 70, width: 90 });
    expect(layoutNumberRuns(['12', { s: ')' }], measure, 0, 100, 'center')).toMatchObject({ x: 35, width: 30 });
  });

  test('a number is cut when it crosses an edge of its cell', () => {
    expect(isNumberInkCut(110, 70, 100, 200)).toBe(false);
    // Flush with both edges, and sub-pixel rounding, still fit.
    expect(isNumberInkCut(100, 100, 100, 200)).toBe(false);
    expect(isNumberInkCut(99.6, 100.8, 100, 200)).toBe(false);
    expect(isNumberInkCut(80, 70, 100, 200)).toBe(true);
    expect(isNumberInkCut(150, 70, 100, 200)).toBe(true);
    expect(isNumberInkCut(100, 0, 100, 50)).toBe(false);
  });

  test('an open edge lets the number run over that side', () => {
    expect(isNumberInkCut(-40, 70, null, 200)).toBe(false);
    expect(isNumberInkCut(150, 70, 100, null)).toBe(false);
    expect(isNumberInkCut(150, 70, null, 200)).toBe(true);
  });

  test('overflow text fills the width with "#", with at least one', () => {
    expect(numberOverflowText(45, measure)).toBe('####');
    expect(numberOverflowText(4, measure)).toBe('#');
    expect(numberOverflowText(0, measure)).toBe('#');
  });
});
