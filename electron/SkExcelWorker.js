// =============================================================================
// Sker Desktop — SkExcel conversion worker (CommonJS, worker_threads).
// Hosts ONE SkExcelLib wasm instance for a single conversion job, then exits.
// Running in a worker isolates the app from the converter: a wasm abort or an
// exit() from callMain() terminates only this worker, never the Electron app.
//   - import : xlsx -> .sker via skexcel_convert(uri, xlsxPath) (writes next to xlsx)
//   - export : .sker -> xlsx via callMain(['/m:sker2xlsx', '/f:...', '/x:...'])
// =============================================================================

const { parentPort, workerData } = require('worker_threads');
const { existsSync } = require('fs');

// The C++ converter calls globalThis.__skExcelProgress(pct) periodically (via
// EM_JS). Relay each tick to the main process. This runs synchronously inside
// the blocking skexcel_convert / callMain call, which is fine for postMessage.
let gLastPct = -1;
globalThis.__skExcelProgress = (pct) => {
  const wPct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  if (wPct === gLastPct) return;
  gLastPct = wPct;
  parentPort.postMessage({ type: 'progress', pct: wPct });
};

(async () => {
  try {
    // Emscripten MODULARIZE factory (CJS). NODERAWFS writes to the real FS.
    const createSkExcel = require(workerData.libPath);
    const mod = await createSkExcel({
      noExitRuntime: true,
      print: () => {},
      printErr: () => {},
    });

    const job = workerData.job || {};
    let result;

    const plain = (type, rc) => {
      if (rc === 2) {
        return type === 'export'
          ? 'The workbook to export was not found.'
          : 'The Excel file was not found.';
      }
      if (type === 'export') return 'This workbook could not be saved as an Excel file.';
      return 'This Excel file could not be read. It may be damaged or not a real .xlsx file.';
    };

    if (job.type === 'import') {
      if (!job.xlsxPath || !existsSync(job.xlsxPath)) {
        result = { ok: false, rc: 2, error: plain('import', 2) };
      } else {
        const convert = mod.cwrap('skexcel_convert', 'number', ['string', 'string']);
        const rc = convert(job.uri || '', job.xlsxPath);
        result = rc === 0 ? { ok: true, rc } : { ok: false, rc, error: plain('import', rc) };
      }
    } else if (job.type === 'export') {
      if (!job.skerPath || !existsSync(job.skerPath)) {
        result = { ok: false, rc: 2, error: plain('export', 2) };
      } else {
        const args = ['/m:sker2xlsx', `/f:${job.skerPath}`];
        if (job.xlsxPath) args.push(`/x:${job.xlsxPath}`);
        const rc = mod.callMain(args) | 0;
        result = rc === 0 ? { ok: true, rc } : { ok: false, rc, error: plain('export', rc) };
      }
    } else {
      result = { ok: false, rc: -1, error: 'Excel conversion failed.' };
    }

    parentPort.postMessage(result);
  } catch (wError) {
    const detail = String(wError?.message || wError);
    console.error(`SkExcel job threw: ${detail}`);
    const exporting = (workerData.job || {}).type === 'export';
    parentPort.postMessage({
      ok: false,
      rc: -2,
      error: exporting
        ? 'Excel export failed. Please try again.'
        : 'Excel import failed. Please try again.',
    });
  }
})();
