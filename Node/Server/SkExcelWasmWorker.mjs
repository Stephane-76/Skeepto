// Worker thread hosting ONE reused SkExcel wasm instance.
//
// It instantiates SkExcelLib.js exactly once, then serves conversion jobs on that single instance
// (no per-request process spawn / module instantiate). Two job kinds:
//   - 'import'  : xlsx -> .sker, via the exported skexcel_convert() (fast ccall path). That C
//                 function already does try/catch + DoneFormatRoot/DoneSpreadSheet teardown, so a
//                 malformed file returns an error code without corrupting the next conversion.
//   - 'export'  : .sker -> xlsx, via callMain(['/m:sker2xlsx', ...]) (main() also tears down).
//
// The pool (SkExcelWasmPool.mjs) owns the recycling policy: the wasm linear memory only grows and
// is never returned to the OS within a single instance, so the pool periodically terminates this
// worker and starts a fresh one to reclaim memory. Nothing here needs to track that.
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { excelJobError } from './SkExcelJobError.mjs';

const require = createRequire(import.meta.url);

// Deployed as .cjs so Node always loads it as CommonJS (require -> module.exports = factory),
// regardless of the package's "type" field.
const wLibPath = workerData?.libPath || require.resolve('./SkExcelLib.cjs');
const wVerbose = !!workerData?.verbose;

// Emscripten MODULARIZE factory (CJS). Instantiated once for the life of this worker.
const createSkExcel = require(wLibPath);

const mod = await createSkExcel({
  // Silence the converter's own stdout/stderr (NODERAWFS still writes files to the real FS).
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
  // callMain runs main(); for sker2xlsx it converts and tears down the singletons on return.
  const args = ['/m:sker2xlsx', `/f:${skerPath}`];
  if (xlsxPath) args.push(`/x:${xlsxPath}`);
  const rc = mod.callMain(args) | 0;
  if (rc === 0) return { ok: true, rc };
  return failed('export', rc, skerPath);
}

parentPort.on('message', (msg) => {
  const { id, type } = msg || {};
  let result;
  try {
    if (type === 'import') {
      result = handleImport(msg);
    } else if (type === 'export') {
      result = handleExport(msg);
    } else if (type === 'ping') {
      result = { ok: true, rc: 0 };
    } else {
      result = { ok: false, rc: -1, error: `unknown job type: ${type}` };
    }
  } catch (wError) {
    // A thrown exception here means the module may be in an undefined state: report and let the
    // pool recycle this worker rather than risk a poisoned instance.
    const detail = String(wError?.message || wError);
    console.error(`SkExcel ${type || 'job'} threw: ${detail}`);
    result = { ok: false, rc: -2, error: excelJobError(type, -2), fatal: true };
  }
  parentPort.postMessage({ id, ...result });
});

// Signal readiness after the module is fully instantiated.
parentPort.postMessage({ id: '__ready__', ok: true });
