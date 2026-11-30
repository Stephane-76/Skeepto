// =============================================================================
// Public one-click sheet (www.skeema.fr/try).
// Same React grid and menus as the app, running entirely in the browser WASM
// engine. No login, no virtual disk, no MongoDB. Files stay on the visitor's
// machine: Open reads a .sker, Download writes one.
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
  const current = getSpreadsheetSession();
  if (current?.local) return;
  stashCollabSession();
  syncSpreadsheetSession(makeUntitledSession());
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
 * Call once at startup. /try turns the flag on and opens a blank local workbook.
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

function pickSkerFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.sker,application/json';
    input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null);
    input.click();
  });
}

export async function openTryWorkbook() {
  const file = await pickSkerFile();
  if (!file) return;
  let text = '';
  try {
    text = await file.text();
  } catch (error) {
    console.error('[try] read failed', error);
    showError('Could not read this file.');
    return;
  }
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
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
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
