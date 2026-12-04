// =============================================================================
// Public Excel conversion for the /try sheet.
// Same SkExcelLib pool as the virtual disk, but no login, no MongoDB, and no
// stored file: the browser uploads an .xlsx or a .sker and gets the other back.
// =============================================================================

import os from 'os';
import path from 'path';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import { getSkExcelChildPool } from './SkExcelChildPool.mjs';

// Public trial only. A larger workbook stays on the virtual disk and in Electron.
// Override with SKEXCEL_TRY_MAX_BYTES (bytes). Default: 8 MB.
const TRY_MAX_BYTES = positiveInt(process.env.SKEXCEL_TRY_MAX_BYTES, 8 * 1024 * 1024);

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function tryTooLargeMessage() {
  return 'This file is too large for the trial. use electron';
}

function fileBase(header, fallback) {
  let name = fallback;
  if (typeof header === 'string' && header.length > 0) {
    try {
      name = decodeURIComponent(header);
    } catch {
      name = header;
    }
  }
  name = path.basename(String(name || fallback));
  name = name.replace(/[^A-Za-z0-9._ -]+/g, '_').trim();
  return name || fallback;
}

function stem(name) {
  return name.replace(/\.(xlsx|sker)$/i, '') || 'workbook';
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sker-try-xlsx-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export default async function SkTryExcel(fastify) {
  const parserOpts = { bodyLimit: TRY_MAX_BYTES };
  fastify.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', ...parserOpts },
    (_request, body, done) => done(null, body),
  );
  fastify.addContentTypeParser(
    'text/plain',
    { parseAs: 'string', ...parserOpts },
    (_request, body, done) => done(null, body),
  );

  // Stop reading once the declared size is already over the trial cap.
  fastify.addHook('onRequest', async (request, reply) => {
    const len = Number(request.headers['content-length']);
    if (Number.isFinite(len) && len > TRY_MAX_BYTES) {
      return reply.code(413).send({ error: tryTooLargeMessage() });
    }
  });

  fastify.setErrorHandler((error, request, reply) => {
    if (error.statusCode === 413 || error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.code(413).send({ error: tryTooLargeMessage() });
    }
    request.log.error(error);
    return reply.code(error.statusCode || 500).send({ error: 'Excel conversion failed.' });
  });

  const routeOpts = { bodyLimit: TRY_MAX_BYTES };

  // .xlsx bytes in, .sker JSON out.
  fastify.post('/api/try/import-xlsx', routeOpts, async (request, reply) => {
    const buf = request.body;
    if (!Buffer.isBuffer(buf) || buf.length < 4) {
      return reply.code(400).send({ error: 'Expected an .xlsx file.' });
    }
    if (buf.length > TRY_MAX_BYTES) {
      return reply.code(413).send({ error: tryTooLargeMessage() });
    }
    const base = stem(fileBase(request.headers['x-filename'], 'workbook.xlsx'));
    try {
      const sker = await withTempDir(async (dir) => {
        const xlsxPath = path.join(dir, `${base}.xlsx`);
        const skerPath = path.join(dir, `${base}.sker`);
        await fs.writeFile(xlsxPath, buf);
        await getSkExcelChildPool().convertXlsxToSker({
          xlsxPath,
          uri: `${base}.sker`,
          fileSize: buf.length,
        });
        if (!existsSync(skerPath)) {
          throw new Error('Excel import produced no workbook.');
        }
        return fs.readFile(skerPath, 'utf8');
      });
      return reply.type('application/json; charset=utf-8').send(sker);
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: error?.message || 'Excel import failed.' });
    }
  });

  // .sker JSON in, .xlsx bytes out.
  fastify.post('/api/try/export-xlsx', routeOpts, async (request, reply) => {
    const sker = typeof request.body === 'string' ? request.body : '';
    if (sker.length < 2) {
      return reply.code(400).send({ error: 'Expected a workbook.' });
    }
    if (Buffer.byteLength(sker) > TRY_MAX_BYTES) {
      return reply.code(413).send({ error: tryTooLargeMessage() });
    }
    const base = stem(fileBase(request.headers['x-filename'], 'workbook.sker'));
    try {
      const xlsx = await withTempDir(async (dir) => {
        const skerPath = path.join(dir, `${base}.sker`);
        const xlsxPath = path.join(dir, `${base}.xlsx`);
        await fs.writeFile(skerPath, sker, 'utf8');
        await getSkExcelChildPool().exportSkerToXlsx({
          skerPath,
          xlsxPath,
          fileSize: Buffer.byteLength(sker),
        });
        if (!existsSync(xlsxPath)) {
          throw new Error('Excel export produced no file.');
        }
        return fs.readFile(xlsxPath);
      });
      return reply
        .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('Content-Disposition', `attachment; filename="${base}.xlsx"`)
        .send(xlsx);
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: error?.message || 'Excel export failed.' });
    }
  });
}
