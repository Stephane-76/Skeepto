/**
 * Layout of a number whose Excel mask holds "_x" / "*x" codes (accounting formats).
 *
 * The engine sends the ordered pieces in the cell JSON key `f_vl`, next to the flat
 * `f_value`: a string is text to draw, `{ s: "x" }` is a blank as wide as x, and
 * `{ f: "x" }` is x repeated over whatever width the cell has left. A single string
 * cannot carry that: the blank and the fill depend on the font and the column width.
 */

/** Upper bound on repeated fill glyphs, so a very wide merge cannot build a huge string. */
const MAX_FILL_REPEAT = 1024;

/** Sub-pixel slack when checking that both groups fit in the cell. */
const FIT_TOLERANCE_PX = 0.5;

/**
 * Flat text of a layout: a blank counts for one space, a fill for nothing.
 * Same rule as the engine uses to build `f_value`.
 *
 * @param {Array<string|{s?: string, f?: string}>} sItems
 * @returns {string}
 */
export function numberLayoutPlainText(sItems) {
  let wText = '';
  for (const wItem of sItems) {
    if (typeof wItem === 'string') {
      wText += wItem;
    } else if (wItem && typeof wItem.s === 'string') {
      wText += ' ';
    }
  }
  return wText;
}

/**
 * Layout pieces of a cell, or null when the cell has none or when they do not
 * describe the text being drawn (the grid sometimes draws another text than `f_value`).
 *
 * @param {{ f_vl?: unknown }} sCell
 * @param {string} sDisplayText text the grid is about to draw
 * @returns {Array<string|{s?: string, f?: string}>|null}
 */
export function cellNumberLayoutItems(sCell, sDisplayText) {
  const wItems = sCell ? sCell.f_vl : null;
  if (!Array.isArray(wItems) || wItems.length === 0) {
    return null;
  }
  if (numberLayoutPlainText(wItems) !== sDisplayText) {
    return null;
  }
  return wItems;
}

/**
 * Place the pieces between two x positions.
 *
 * With a fill that fits, what precedes it is pinned to the left edge and what follows
 * to the right edge (Excel ignores the horizontal alignment in that case). Without a
 * fill, or when the pieces are wider than the cell, they are laid out as one block that
 * follows the alignment, like any other cell text.
 *
 * @param {Array<string|{s?: string, f?: string}>} sItems
 * @param {(text: string) => number} sMeasure width of a text in the current font
 * @param {number} sLeft left edge of the content box
 * @param {number} sRight right edge of the content box
 * @param {"left"|"center"|"right"} sAlignment
 * @returns {{
 *   runs: Array<{ text: string, x: number, width: number }>,
 *   fill: { text: string, x: number, width: number } | null,
 *   x: number,
 *   width: number,
 * }} `x` / `width` span everything laid out, blanks included (the whole box with a fill).
 */
export function layoutNumberRuns(sItems, sMeasure, sLeft, sRight, sAlignment) {
  const wBefore = [];
  const wAfter = [];
  let wBeforeWidth = 0;
  let wAfterWidth = 0;
  let wFillText = null;

  for (const wItem of sItems) {
    let wPiece = null;
    if (typeof wItem === 'string') {
      if (wItem.length === 0) {
        continue;
      }
      wPiece = { text: wItem, width: sMeasure(wItem) };
    } else if (wItem && typeof wItem.s === 'string') {
      wPiece = { text: '', width: sMeasure(wItem.s) };
    } else if (wItem && typeof wItem.f === 'string') {
      // One fill per section; anything after the first is ignored.
      if (wFillText === null) {
        wFillText = wItem.f;
      }
      continue;
    } else {
      continue;
    }
    if (wFillText === null) {
      wBefore.push(wPiece);
      wBeforeWidth += wPiece.width;
    } else {
      wAfter.push(wPiece);
      wAfterWidth += wPiece.width;
    }
  }

  const wRuns = [];
  const wPlace = (sPieces, sStartX) => {
    let wX = sStartX;
    for (const wPiece of sPieces) {
      if (wPiece.text.length > 0) {
        wRuns.push({ text: wPiece.text, x: wX, width: wPiece.width });
      }
      wX += wPiece.width;
    }
  };

  const wBoxWidth = sRight - sLeft;
  const wTotalWidth = wBeforeWidth + wAfterWidth;
  if (wFillText !== null && wTotalWidth <= wBoxWidth + FIT_TOLERANCE_PX) {
    const wAfterX = sRight - wAfterWidth;
    wPlace(wBefore, sLeft);
    wPlace(wAfter, wAfterX);
    const wFillX = sLeft + wBeforeWidth;
    return {
      runs: wRuns,
      fill: { text: wFillText, x: wFillX, width: Math.max(0, wAfterX - wFillX) },
      x: sLeft,
      width: wBoxWidth,
    };
  }

  let wStartX = sRight - wTotalWidth;
  if (sAlignment === 'left') {
    wStartX = sLeft;
  } else if (sAlignment === 'center') {
    wStartX = sLeft + (wBoxWidth - wTotalWidth) / 2;
  }
  wPlace(wBefore, wStartX);
  wPlace(wAfter, wStartX + wBeforeWidth);
  return { runs: wRuns, fill: null, x: wStartX, width: wTotalWidth };
}

/**
 * True when a number drawn over [sInkX, sInkX + sInkWidth] is cut by its cell, in which
 * case Excel shows "####" instead of misleading digits ("360" for "375 360").
 *
 * A bound set to null is open: the number is allowed to run over that side (it spills
 * into empty neighbors, or the cell itself is only partly inside the viewport).
 *
 * @param {number} sInkX
 * @param {number} sInkWidth
 * @param {number|null} sLeft left edge of the cell
 * @param {number|null} sRight right edge of the cell
 * @returns {boolean}
 */
export function isNumberInkCut(sInkX, sInkWidth, sLeft, sRight) {
  if (!(sInkWidth > 0)) {
    return false;
  }
  if (sLeft !== null && sInkX < sLeft - FIT_TOLERANCE_PX) {
    return true;
  }
  if (sRight !== null && sInkX + sInkWidth > sRight + FIT_TOLERANCE_PX) {
    return true;
  }
  return false;
}

/**
 * Text shown for a number that does not fit: "#" repeated over the given width, and at
 * least one so the cell never looks empty.
 *
 * @param {number} sWidth
 * @param {(text: string) => number} sMeasure
 * @returns {string}
 */
export function numberOverflowText(sWidth, sMeasure) {
  return numberFillText('#', sWidth, sMeasure) || '#';
}

/**
 * Text to draw in a fill area: the fill glyph repeated as many times as it fits.
 * Empty for a blank fill (the usual "* ") or when not even one glyph fits.
 *
 * @param {string} sFillText
 * @param {number} sFillWidth
 * @param {(text: string) => number} sMeasure
 * @returns {string}
 */
export function numberFillText(sFillText, sFillWidth, sMeasure) {
  if (typeof sFillText !== 'string' || sFillText.trim() === '') {
    return '';
  }
  const wGlyphWidth = sMeasure(sFillText);
  if (!(wGlyphWidth > 0) || !(sFillWidth >= wGlyphWidth)) {
    return '';
  }
  const wCount = Math.min(MAX_FILL_REPEAT, Math.floor(sFillWidth / wGlyphWidth));
  return sFillText.repeat(wCount);
}
