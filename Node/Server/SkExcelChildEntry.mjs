// Child process hosting ONE reused SkExcel wasm instance, talking to the pool over Node IPC.
//
// Same job model as SkExcelWasmWorker.mjs, but this runs in a SEPARATE OS process. That gives hard
// OS-level isolation: when the pool kills this process to recycle it, the kernel reclaims ALL of
// its memory unconditionally (including the wasm linear-memory high-water mark), and a native crash
// here cannot take down the server process.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { excelJobError } from './SkExcelJobError.mjs';

const require = createRequire(import.meta.url);

// Deployed as .cjs so Node loads it as CommonJS (require -> module.exports = factory).
const wLibPath = process.env.SKEXCEL_LIB_PATH || require.resolve('./SkExcelLib.cjs');
const wVerbose = process.env.SKEXCEL_WASM_VERBOSE === '1';

const createSkExcel = require(wLibPath);
const mod = await createSkExcel({
  print: wVerbose ? undefined : () => {},
  printErr: wVerbose ? undefined : () => {},
});

const convertImport = mod.cwrap('skexcel_convert', 'number', ['string', 'string']);

function failed(type, rc, detail) {
  if (detail) console.error(`SkExcel ${type} failed (rc=${rc}): ${detail}`);
  return { ok: false, rc, error: excelJobError(type, rc) };
}

function handleImport({ xlsxPath, uri }) {
  if (!xlsxPath || !existsSync(xlsxPath)) {
    return failed('import', 2, xlsxPath || '(empty path)');
  }
  const rc = convertImport(uri || '', xlsxPath);
  if (rc === 0) return { ok: true, rc };
  return failed('import', rc, xlsxPath);
}

function handleExport({ skerPath, xlsxPath }) {
  if (!skerPath || !existsSync(skerPath)) {
    return failed('export', 2, skerPath || '(empty path)');
  }
  const args = ['/m:sker2xlsx', `/f:${skerPath}`];
  if (xlsxPath) args.push(`/x:${xlsxPath}`);
  const rc = mod.callMain(args) | 0;
  if (rc === 0) return { ok: true, rc };
  return failed('export', rc, skerPath);
}

process.on('message', (msg) => {
  const { id, type } = msg || {};
  let result;
  try {
    if (type === 'import') result = handleImport(msg);
    else if (type === 'export') result = handleExport(msg);
    else if (type === 'ping') result = { ok: true, rc: 0 };
    else result = { ok: false, rc: -1, error: `unknown job type: ${type}` };
  } catch (wError) {
    const detail = String(wError?.message || wError);
    console.error(`SkExcel ${type || 'job'} threw: ${detail}`);
    result = { ok: false, rc: -2, error: excelJobError(type, -2), fatal: true };
  }
  process.send({ id, ...result });
});

// Signal readiness once the module is fully instantiated.
process.send({ id: '__ready__', ok: true });
