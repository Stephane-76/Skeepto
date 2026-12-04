// =============================================================================
// Public one-click sheet (www.skeema.fr/try).
// Same React grid and menus as the app, running entirely in the browser WASM
// engine. No login, no virtual disk, no MongoDB. Files stay on the visitor's
// machine: Open reads a .sker, Save writes one. Import Excel and Export
// Excel call the server's SkExcelLib (no account, no virtual disk).
// =============================================================================

import { isDesktop } from './desktop/SkDesktopMode.js';
import {
  clearSpreadsheetSession,
  getSpreadsheetSession,
  syncSpreadsheetSession,
} from './SkActiveFile.js';
import { showError } from './skDialog.js';

const TRY_FLAG = 'skerTry';
const TRY_STASH = 'skerTryStash';

// Workbook JSON picked by Open. Kept in memory: sessionStorage is too small
// for a real .sker, and the collab session must not carry this payload.
let stagedWorkbookJson = null;

// Served from excel/example.sker (Node) and from public/excel after the React build.
const TRY_EXAMPLE_URL = '/excel/example.sker';
const TRY_EXAMPLE_NAME = 'example.sker';

function currentPath() {
  if (typeof window === 'undefined') return '';
  const path = window.location.pathname || '/';
  return path.replace(/\/+$/, '') || '/';
}

export function isTryMode() {
  if (typeof window === 'undefined') return false;
  if (currentPath() === '/try') return true;
  try {
    return sessionStorage.getItem(TRY_FLAG) === '1';
  } catch {
    return false;
  }
}

/** Desktop Electron or the public /try sheet: no collaboration server. */
export function isOfflineClient() {
  return isDesktop || isTryMode();
}

function makeUntitledSession() {
  return {
    path: `untitled://${Date.now()}.sker`,
    name: 'Untitled.sker',
    canWrite: true,
    isNew: true,
    local: true,
  };
}

function makeExampleSession() {
  return {
    path: TRY_EXAMPLE_NAME,
    name: TRY_EXAMPLE_NAME,
    canWrite: true,
    isNew: false,
    local: true,
    example: true,
  };
}

function stashCollabSession() {
  const current = getSpreadsheetSession();
  if (!current?.path || current.local) return;
  try {
    sessionStorage.setItem(TRY_STASH, JSON.stringify(current));
  } catch {
    // Private mode: the demo still starts, the previous session is not restored.
  }
}

function seedTrySession() {
  if (!isTryMode()) return;
  if (stagedWorkbookJson) return;
  const current = getSpreadsheetSession();
  if (!current?.local) stashCollabSession();
  syncSpreadsheetSession(makeExampleSession());
}

function leaveTryMode() {
  try {
    sessionStorage.removeItem(TRY_FLAG);
  } catch {
    // ignore
  }
  let stashed = null;
  try {
    const raw = sessionStorage.getItem(TRY_STASH);
    sessionStorage.removeItem(TRY_STASH);
    stashed = raw ? JSON.parse(raw) : null;
  } catch {
    stashed = null;
  }
  if (stashed?.path && !stashed.local) {
    syncSpreadsheetSession(stashed);
    return;
  }
  if (getSpreadsheetSession()?.local) {
    clearSpreadsheetSession();
  }
}

/**
 * Call once at startup. /try turns the flag on and opens excel/example.sker.
 * /login and /virtualdisk leave the demo and restore the previous collab session.
 */
export function bootTryMode() {
  if (typeof window === 'undefined') return;
  const path = currentPath();
  if (path === '/login' || path === '/virtualdisk') {
    leaveTryMode();
    return;
  }
  if (path === '/try') {
    try {
      sessionStorage.setItem(TRY_FLAG, '1');
    } catch {
      // The path check in isTryMode still keeps this first load in demo mode.
    }
  }
  if (isTryMode()) {
    seedTrySession();
  }
}

function requestSessionLoad() {
  if (typeof window.__skerDesktopLoadFromSession === 'function') {
    window.__skerDesktopLoadFromSession();
    return;
  }
  if (typeof window.__skerNavigate === 'function') {
    window.__skerNavigate('/spreadsheet');
  }
}

export function newTryWorkbook() {
  stagedWorkbookJson = null;
  syncSpreadsheetSession(makeUntitledSession());
  requestSessionLoad();
}

function extractWorkbookUri(text) {
  try {
    const parsed = JSON.parse(text);
    const uri = parsed?.uri;
    return typeof uri === 'string' && uri.length > 0 ? uri : null;
  } catch {
    return null;
  }
}

// The input must stay in the document until the bytes are read. A detached
// picker is collected early, and Safari then fails the read with
// "The I/O read operation failed."
function pickFileContents(accept, asText) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);
    const finish = (value) => {
      input.remove();
      resolve(value);
    };
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) {
        finish(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => finish({ name: file.name || '', data: reader.result });
      reader.onerror = () => finish({ name: file.name || '', error: reader.error });
      if (asText) reader.readAsText(file);
      else reader.readAsArrayBuffer(file);
    });
    input.click();
  });
}

// Keep in step with Node/Server/SkTryExcel.mjs (SKEXCEL_TRY_MAX_BYTES, default 8 MB).
const TRY_MAX_BYTES = 8 * 1024 * 1024;

function tryTooLargeMessage() {
  return 'This file is too large for the trial. use electron';
}

function setBusy(text) {
  if (typeof window.__skerSetBusy === 'function') {
    window.__skerSetBusy(text || null, null);
  }
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function readError(response) {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.error === 'string' && parsed.error) return parsed.error;
  } catch {
    // The body is not a JSON error.
  }
  return text && text.length < 300 ? text : '';
}

export async function openTryWorkbook() {
  const file = await pickFileContents('.sker,application/json', true);
  if (!file) return;
  if (file.error || typeof file.data !== 'string') {
    console.error('[try] read failed', file.error);
    showError('Could not read this file. If it is in iCloud, download it first.');
    return;
  }
  const text = file.data;
  const uri = extractWorkbookUri(text);
  if (!uri) {
    showError('This file is not a Skeepto workbook (.sker).');
    return;
  }
  stagedWorkbookJson = text;
  const name = file.name && /\.sker$/i.test(file.name) ? file.name : `${file.name || 'workbook'}.sker`;
  syncSpreadsheetSession({
    path: uri,
    name,
    canWrite: true,
    isNew: false,
    local: true,
  });
  requestSessionLoad();
}

/** Bundled demo workbook. Returns the .sker JSON text. */
export async function fetchTryExampleWorkbook() {
  const response = await fetch(TRY_EXAMPLE_URL, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error('Example workbook was not found.');
  }
  const text = await response.text();
  if (!extractWorkbookUri(text)) {
    throw new Error('Example workbook is not a Skeepto file.');
  }
  return text;
}

/** JSON staged by Open, or null. Consumed once so a later New does not reload it. */
export function takeStagedTryWorkbook() {
  const json = stagedWorkbookJson;
  stagedWorkbookJson = null;
  return json;
}

export async function downloadTryWorkbook() {
  const ui = typeof window !== 'undefined' ? window.SkUISpreadSheet : null;
  if (!ui || typeof ui.writeJson !== 'function' || typeof ui.getActiveWorkBook !== 'function') {
    return;
  }
  try {
    await window.SkSpreadSheet?.waitForRecalcIdle?.();
  } catch {
    // Save whatever is already consistent.
  }
  const uri = ui.getActiveWorkBook();
  const json = uri ? ui.writeJson(uri) : '';
  if (typeof json !== 'string' || json.length === 0) {
    showError('Nothing to download yet.');
    return;
  }
  const session = getSpreadsheetSession();
  let name = session?.name || 'Untitled.sker';
  if (!/\.sker$/i.test(name)) name = `${name}.sker`;
  downloadBlob(new Blob([json], { type: 'application/json' }), name);
}

/** Import an .xlsx through SkExcelLib and open the resulting workbook. */
export async function importTryExcel() {
  const file = await pickFileContents(
    '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    false,
  );
  if (!file) return;
  if (file.error || !(file.data instanceof ArrayBuffer)) {
    console.error('[try] excel read failed', file.error);
    showError('Could not read this Excel file. If it is in iCloud, download it first.');
    return;
  }
  if (file.data.byteLength > TRY_MAX_BYTES) {
    showError(tryTooLargeMessage());
    return;
  }
  setBusy('Importing Excel…');
  try {
    const response = await fetch('/api/try/import-xlsx', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name || 'workbook.xlsx'),
      },
      body: file.data,
    });
    if (!response.ok) {
      showError((await readError(response)) || 'Excel import failed.');
      return;
    }
    const text = await response.text();
    const uri = extractWorkbookUri(text);
    if (!uri) {
      showError('Excel import did not produce a workbook.');
      return;
    }
    stagedWorkbookJson = text;
    const stem = String(file.name || 'workbook').replace(/\.xlsx$/i, '');
    syncSpreadsheetSession({
      path: uri,
      name: `${stem}.sker`,
      canWrite: true,
      isNew: false,
      local: true,
    });
    requestSessionLoad();
  } catch (error) {
    console.error('[try] excel import failed', error);
    showError(error?.message || 'Excel import failed.');
  } finally {
    setBusy(null);
  }
}

/** Export the open workbook to an .xlsx download via SkExcelLib. */
export async function exportTryExcel() {
  const ui = typeof window !== 'undefined' ? window.SkUISpreadSheet : null;
  if (!ui || typeof ui.writeJson !== 'function' || typeof ui.getActiveWorkBook !== 'function') {
    return;
  }
  setBusy('Exporting to Excel…');
  try {
    await window.SkSpreadSheet?.waitForRecalcIdle?.();
    const uri = ui.getActiveWorkBook();
    const json = uri ? ui.writeJson(uri) : '';
    if (typeof json !== 'string' || json.length === 0) {
      showError('Nothing to export yet.');
      return;
    }
    if (new TextEncoder().encode(json).byteLength > TRY_MAX_BYTES) {
      showError(tryTooLargeMessage());
      return;
    }
    const session = getSpreadsheetSession();
    let name = session?.name || 'workbook.sker';
    if (!/\.sker$/i.test(name)) name = `${name}.sker`;
    const response = await fetch('/api/try/export-xlsx', {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Filename': encodeURIComponent(name),
      },
      body: json,
    });
    if (!response.ok) {
      showError((await readError(response)) || 'Excel export failed.');
      return;
    }
    const blob = await response.blob();
    downloadBlob(blob, name.replace(/\.sker$/i, '.xlsx'));
  } catch (error) {
    console.error('[try] excel export failed', error);
    showError(error?.message || 'Excel export failed.');
  } finally {
    setBusy(null);
  }
}

/** Cmd/Ctrl+N, O, S — same letters as the desktop File menu. */
export function installTryShortcuts() {
  if (!isTryMode()) return () => {};
  const onKey = (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = String(event.key || '').toLowerCase();
    if (key === 's') {
      event.preventDefault();
      void downloadTryWorkbook();
    } else if (key === 'o') {
      event.preventDefault();
      void openTryWorkbook();
    } else if (key === 'n' && !event.shiftKey) {
      event.preventDefault();
      newTryWorkbook();
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
