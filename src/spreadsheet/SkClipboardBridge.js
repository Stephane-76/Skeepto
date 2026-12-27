//=============================================================================
// SkClipboardBridge
// Keep the OS clipboard and the WASM engine clipboard in sync.
//=============================================================================

let sLastEnginePlain = "";
let sLastEngineJson = "";

function engineUi() {
  return typeof window !== "undefined" ? window.SkUISpreadSheet : null;
}

export function readEngineClipboard() {
  const wUi = engineUi();
  if (!wUi || typeof wUi.getClipboard !== "function") {
    return "";
  }
  try {
    const wText = wUi.getClipboard();
    return wText != null ? String(wText) : "";
  } catch (_) {
    return "";
  }
}

export function writeEngineClipboard(sText) {
  const wUi = engineUi();
  if (!wUi || typeof wUi.setClipboard !== "function") {
    return false;
  }
  try {
    wUi.setClipboard(sText != null ? String(sText) : "");
    return true;
  } catch (_) {
    return false;
  }
}

export function parseClipboardJson(sText) {
  if (sText == null) {
    return null;
  }
  const wText = String(sText).trim();
  if (!wText.startsWith("{")) {
    return null;
  }
  try {
    const wDoc = JSON.parse(wText);
    if (
      wDoc &&
      typeof wDoc === "object" &&
      Array.isArray(wDoc.cells) &&
      Array.isArray(wDoc.select)
    ) {
      return wDoc;
    }
  } catch (_) {
    return null;
  }
  return null;
}

export function isSkerClipboardJson(sText) {
  return parseClipboardJson(sText) != null;
}

function colLettersToIndex0(sLetters) {
  const wLetters = String(sLetters || "").toUpperCase();
  if (wLetters === "@") {
    return 0;
  }
  let wIndex = 0;
  for (let wI = 0; wI < wLetters.length; wI++) {
    const wCode = wLetters.charCodeAt(wI);
    if (wCode < 65 || wCode > 90) {
      return -1;
    }
    wIndex = wIndex * 26 + (wCode - 64);
  }
  return wIndex;
}

function indexToColLetters0(sCol) {
  const wCol = Number(sCol) || 0;
  if (wCol <= 0) {
    return "@";
  }
  let wN = wCol;
  let wOut = "";
  while (wN > 0) {
    const wRem = (wN - 1) % 26;
    wOut = String.fromCharCode(65 + wRem) + wOut;
    wN = Math.floor((wN - 1) / 26);
  }
  return wOut;
}

function parseRelativeCellRef(sRef) {
  const wMatch = String(sRef || "")
    .trim()
    .match(/^(@|[A-Za-z]+)(\d+)$/);
  if (!wMatch) {
    return null;
  }
  const wCol = colLettersToIndex0(wMatch[1]);
  const wRow = Number(wMatch[2]);
  if (wCol < 0 || !Number.isFinite(wRow) || wRow < 0) {
    return null;
  }
  return { row: wRow, col: wCol };
}

function relativeCellRef(sRow, sCol) {
  return `${indexToColLetters0(sCol)}${Number(sRow) || 0}`;
}

function sharedList(sDoc, sKey) {
  return Array.isArray(sDoc?.[sKey]) ? sDoc[sKey] : [];
}

function cellFormulaText(sCell, sDoc) {
  if (sCell == null || typeof sCell !== "object") {
    return "";
  }
  if (typeof sCell.f === "string" && sCell.f !== "") {
    return sCell.f.startsWith("=") ? sCell.f : `=${sCell.f}`;
  }
  if (sCell.fi != null) {
    const wFormulas = sharedList(sDoc, "fi");
    const wFormula = wFormulas[Number(sCell.fi)];
    if (wFormula != null && String(wFormula) !== "") {
      const wText = String(wFormula);
      return wText.startsWith("=") ? wText : `=${wText}`;
    }
  }
  return "";
}

function scalarPlainText(sType, sValue) {
  if (sValue == null) {
    return "";
  }
  if (sType === "n") {
    return "";
  }
  if (typeof sValue === "object") {
    // Class / nested payloads are not user-facing clipboard text.
    if (sValue.v != null && typeof sValue.v !== "object") {
      return String(sValue.v);
    }
    if (sValue.c && sValue.c.v != null && typeof sValue.c.v !== "object") {
      return String(sValue.c.v);
    }
    return "";
  }
  return String(sValue);
}

function cellValueText(sCell, sDoc) {
  if (sCell == null || typeof sCell !== "object") {
    return "";
  }
  if (sCell.si != null) {
    const wStrings = sharedList(sDoc, "si");
    const wValue = wStrings[Number(sCell.si)];
    return wValue != null ? String(wValue) : "";
  }
  // Cell-class instance: copy Json stores the visible scalar on `cl`.
  if (sCell.cl && typeof sCell.cl === "object") {
    const wClassText = scalarPlainText(sCell.cl.t, sCell.cl.v);
    if (wClassText !== "") {
      return wClassText;
    }
  }
  if (sCell.v == null) {
    return "";
  }
  return scalarPlainText(sCell.t, sCell.v);
}

function cellPlainText(sCell, sDoc, sPreferFormula) {
  if (sPreferFormula) {
    const wFormula = cellFormulaText(sCell, sDoc);
    if (wFormula !== "") {
      return wFormula;
    }
  }
  const wValue = cellValueText(sCell, sDoc);
  if (wValue !== "") {
    return wValue;
  }
  return cellFormulaText(sCell, sDoc);
}

/** Convert a Skeepto copy payload to Excel-like TSV / plain text. */
export function skerClipboardToPlainText(sText, sPreferFormula = false) {
  const wDoc = parseClipboardJson(sText);
  if (!wDoc) {
    return sText != null ? String(sText) : "";
  }
  const wCells = [];
  let wMaxRow = 0;
  let wMaxCol = 0;
  for (const wCell of wDoc.cells) {
    const wPos = parseRelativeCellRef(wCell && wCell.c);
    if (!wPos) {
      continue;
    }
    wCells.push({
      row: wPos.row,
      col: wPos.col,
      text: cellPlainText(wCell, wDoc, sPreferFormula),
    });
    if (wPos.row > wMaxRow) {
      wMaxRow = wPos.row;
    }
    if (wPos.col > wMaxCol) {
      wMaxCol = wPos.col;
    }
  }
  if (wCells.length === 0) {
    return "";
  }
  const wGrid = [];
  for (let wRow = 0; wRow <= wMaxRow; wRow++) {
    wGrid[wRow] = [];
    for (let wCol = 0; wCol <= wMaxCol; wCol++) {
      wGrid[wRow][wCol] = "";
    }
  }
  for (const wCell of wCells) {
    wGrid[wCell.row][wCell.col] = wCell.text;
  }
  return wGrid.map((wRow) => wRow.join("\t")).join("\n");
}

function splitTsv(sText) {
  const wNormalized = String(sText ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const wRows = wNormalized.split("\n");
  if (wRows.length > 1 && wRows[wRows.length - 1] === "") {
    wRows.pop();
  }
  return wRows.map((wRow) => wRow.split("\t"));
}

function looksNumeric(sText) {
  if (sText == null || sText === "") {
    return false;
  }
  return /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(String(sText).trim());
}

/** Build a minimal Skeepto copy payload from plain text or TSV. */
export function plainTextToSkerClipboard(sText) {
  const wRows = splitTsv(sText);
  const wCells = [];
  const wStrings = [];
  for (let wRow = 0; wRow < wRows.length; wRow++) {
    const wCols = wRows[wRow];
    for (let wCol = 0; wCol < wCols.length; wCol++) {
      const wValue = wCols[wCol] != null ? String(wCols[wCol]) : "";
      const wCell = { c: relativeCellRef(wRow, wCol) };
      if (wValue.startsWith("=")) {
        wCell.f = wValue;
      } else if (looksNumeric(wValue)) {
        wCell.t = wValue.includes(".") || /[eE]/.test(wValue) ? "d" : "i";
        wCell.v = wCell.t === "d" ? Number(wValue) : parseInt(wValue, 10);
      } else if (wValue !== "") {
        wCell.si = wStrings.length;
        wStrings.push(wValue);
      }
      wCells.push(wCell);
    }
  }
  return JSON.stringify({
    select: [{ p: [1, 1] }],
    cells: wCells,
    si: wStrings,
  });
}

function desktopClipboard() {
  return typeof window !== "undefined" ? window.skerDesktop : null;
}

function writeDesktopClipboard(sText) {
  const wDesktop = desktopClipboard();
  if (!wDesktop || typeof wDesktop.writeClipboard !== "function") {
    return false;
  }
  try {
    wDesktop.writeClipboard(sText != null ? String(sText) : "");
    return true;
  } catch (_) {
    return false;
  }
}

function readDesktopClipboard() {
  const wDesktop = desktopClipboard();
  if (!wDesktop || typeof wDesktop.readClipboard !== "function") {
    return null;
  }
  try {
    const wText = wDesktop.readClipboard();
    return wText != null ? String(wText) : "";
  } catch (_) {
    return null;
  }
}

function fallbackWriteOsClipboard(sText) {
  if (typeof document === "undefined") {
    return false;
  }
  const wPrev = document.activeElement;
  const wPrevStart =
    wPrev && typeof wPrev.selectionStart === "number" ? wPrev.selectionStart : null;
  const wPrevEnd =
    wPrev && typeof wPrev.selectionEnd === "number" ? wPrev.selectionEnd : null;
  const wArea = document.createElement("textarea");
  wArea.value = sText != null ? String(sText) : "";
  wArea.setAttribute("readonly", "");
  wArea.style.position = "fixed";
  wArea.style.left = "-9999px";
  document.body.appendChild(wArea);
  wArea.select();
  let wOk = false;
  try {
    wOk = document.execCommand("copy");
  } catch (_) {
    wOk = false;
  }
  document.body.removeChild(wArea);
  // execCommand focuses the helper field; put the caret back in the editor.
  if (wPrev && typeof wPrev.focus === "function") {
    try {
      wPrev.focus({ preventScroll: true });
    } catch (_) {
      wPrev.focus();
    }
    if (
      wPrevStart != null &&
      wPrevEnd != null &&
      typeof wPrev.setSelectionRange === "function"
    ) {
      try {
        wPrev.setSelectionRange(wPrevStart, wPrevEnd);
      } catch (_) {
        // Some inputs do not support setSelectionRange.
      }
    }
  }
  return wOk;
}

/** Write the OS clipboard without awaiting, so the user gesture is kept. */
export function writeOsClipboardSync(sText) {
  const wText = sText != null ? String(sText) : "";
  if (writeDesktopClipboard(wText)) {
    return true;
  }
  return fallbackWriteOsClipboard(wText);
}

export function readOsClipboardSync() {
  const wDesktopText = readDesktopClipboard();
  return wDesktopText != null ? wDesktopText : "";
}

export async function writeOsClipboard(sText) {
  const wText = sText != null ? String(sText) : "";
  // Electron: write the native pasteboard first. Async clipboard APIs often
  // fail here, and execCommand loses the user gesture after an await.
  if (writeDesktopClipboard(wText)) {
    return true;
  }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(wText);
      return true;
    }
  } catch (_) {
    // Fall through to execCommand when the async clipboard API is blocked.
  }
  return fallbackWriteOsClipboard(wText);
}

export async function readOsClipboard() {
  const wDesktopText = readDesktopClipboard();
  if (wDesktopText != null) {
    return wDesktopText;
  }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
      const wText = await navigator.clipboard.readText();
      return wText != null ? String(wText) : "";
    }
  } catch (_) {
    return "";
  }
  return "";
}

export function rememberEngineClipboard(sJson, sPlain) {
  sLastEngineJson = sJson != null ? String(sJson) : "";
  sLastEnginePlain = sPlain != null ? String(sPlain) : "";
}

export function lastEngineClipboardPlain() {
  return sLastEnginePlain;
}

export function lastEngineClipboardJson() {
  return sLastEngineJson;
}

/** After a cell copy/cut, publish readable text to the OS clipboard. */
export async function publishEngineClipboardToOs() {
  const wJson = readEngineClipboard();
  // Prefer formulas so a paste into another app keeps the edited expression.
  const wPlain = skerClipboardToPlainText(wJson, true);
  rememberEngineClipboard(wJson, wPlain);
  if (wPlain !== "" || wJson !== "") {
    writeOsClipboardSync(wPlain);
    await writeOsClipboard(wPlain);
  }
  return wPlain;
}

/**
 * Text to insert into an in-place editor.
 * OS text wins, unless it is a Skeepto JSON payload or empty.
 */
export function plainTextForInplacePaste(sOsText) {
  const wOs = sOsText != null ? String(sOsText) : "";
  if (wOs !== "" && isSkerClipboardJson(wOs)) {
    return skerClipboardToPlainText(wOs, true);
  }
  if (wOs !== "") {
    return wOs;
  }
  const wEngine = readEngineClipboard();
  if (wEngine !== "") {
    return skerClipboardToPlainText(wEngine, true);
  }
  return sLastEnginePlain;
}

/**
 * Engine payload to paste into cells.
 * Keep the rich JSON copy when the OS clipboard still holds that copy's text.
 */
export function enginePayloadForCellPaste(sOsText) {
  const wOs = sOsText != null ? String(sOsText) : "";
  const wEngine = readEngineClipboard();
  if (wOs !== "" && isSkerClipboardJson(wOs)) {
    return wOs;
  }
  if (wOs === "") {
    return wEngine;
  }
  if (
    wEngine !== "" &&
    isSkerClipboardJson(wEngine) &&
    (wOs === sLastEnginePlain ||
      wOs === skerClipboardToPlainText(wEngine, true) ||
      wOs === skerClipboardToPlainText(wEngine, false))
  ) {
    return wEngine;
  }
  return plainTextToSkerClipboard(wOs);
}

/** After copying text from an in-place editor, mirror it to the engine clipboard. */
export function publishInplaceTextToEngine(sText) {
  const wText = sText != null ? String(sText) : "";
  const wJson = plainTextToSkerClipboard(wText);
  writeEngineClipboard(wJson);
  rememberEngineClipboard(wJson, wText);
}
