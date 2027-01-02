// Web Share Target intake: POST /share-target stages bytes and redirects;
// GET /api/body-comp/share-staged/:id (authenticated) claims them once.
//
// No mocking of the staging module itself — it's a plain in-memory Map, so
// exercising it for real through both routes is cheap and pins the actual
// single-use/expiry contract, not a mock's idea of it.

import { describe, test, expect, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import fs from 'fs/promises';
import path from 'path';

const mod = (p) => new URL(p, import.meta.url).pathname;

jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, res, next) => {
    const userId = req.header('x-test-user');
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    req.user = { id: userId, _id: userId, userId };
    next();
  },
  optionalAuth: (req, res, next) => next(),
}));

const { default: shareTargetRoutes } = await import('../../routes/shareTargetRoutes.js');
const { default: bodyCompRoutes } = await import('../../routes/bodyCompRoutes.js');
const { __clearAllStagedForTests, stageFile } = await import('../../services/shareTargetStaging.js');

function buildApp() {
  const app = express();
  app.use('/share-target', shareTargetRoutes);
  app.use('/api/body-comp', bodyCompRoutes);
  return app;
}

const REAL_PDF = Buffer.from('%PDF-1.4\n%test pdf content for staging\n', 'latin1');
const NOT_A_REAL_FILE = Buffer.from('this is just plain text, not a pdf or image', 'utf8');
// Same cwd-relative convention as bodyCompXlsxParser.test.js.
const REAL_XLSX_PATH = path.resolve(process.cwd(), '../../../DOCS/body_comp.xlsx');

describe('POST /share-target', () => {
  test('stages a valid file and 303-redirects to /scan-import with a stagedId', async () => {
    const res = await request(buildApp())
      .post('/share-target')
      .attach('file', REAL_PDF, { filename: 'report.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(303);
    const location = new URL(res.headers.location, 'http://localhost');
    expect(location.pathname).toBe('/scan-import');
    expect(location.searchParams.get('stagedId')).toBeTruthy();
    expect(location.searchParams.get('error')).toBeNull();
  });

  test('redirects with error=unsupported_type when content sniffing fails, regardless of declared type', async () => {
    const res = await request(buildApp())
      .post('/share-target')
      // Declares PDF, but the bytes are plain text — sniffing must win.
      .attach('file', NOT_A_REAL_FILE, { filename: 'report.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(303);
    const location = new URL(res.headers.location, 'http://localhost');
    expect(location.searchParams.get('error')).toBe('unsupported_type');
    expect(location.searchParams.get('stagedId')).toBeNull();
  });

  // The coordinator's own scope addition: now that the Arboleaf ".xlsx"
  // history export is the PRIMARY import path (manifest.json's share_target
  // now advertises it), a shared export must stage successfully here too —
  // the exact same file that a picked-file upload accepts
  // (bodyCompImport.test.js), not rejected for being a zip the signature
  // sniff alone can't identify (see fileSniff.js's header).
  test('stages a REAL Arboleaf .xlsx export, not just PDF/image', async () => {
    const buffer = await fs.readFile(REAL_XLSX_PATH);
    const res = await request(buildApp())
      .post('/share-target')
      .attach('file', buffer, {
        filename: 'body_comp.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(res.status).toBe(303);
    const location = new URL(res.headers.location, 'http://localhost');
    expect(location.searchParams.get('error')).toBeNull();
    expect(location.searchParams.get('stagedId')).toBeTruthy();
  });

  test('redirects with error=no_file when no file field is sent', async () => {
    const res = await request(buildApp()).post('/share-target');
    expect(res.status).toBe(303);
    const location = new URL(res.headers.location, 'http://localhost');
    expect(location.searchParams.get('error')).toBe('no_file');
  });

  test('a second file is refused with a redirect, not staged and not a 500', async () => {
    const res = await request(buildApp())
      .post('/share-target')
      .attach('file', REAL_PDF, { filename: 'a.pdf', contentType: 'application/pdf' })
      .attach('file', REAL_PDF, { filename: 'b.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(303);
    const location = new URL(res.headers.location, 'http://localhost');
    expect(location.searchParams.get('stagedId')).toBeNull();
    expect(location.searchParams.get('error')).toBe('server_error');
  });

  test('a flood of text fields is refused the same way', async () => {
    const req = request(buildApp()).post('/share-target');
    for (let i = 0; i < 40; i += 1) req.field(`f${i}`, 'x');
    const res = await req;
    expect(res.status).toBe(303);
    expect(new URL(res.headers.location, 'http://localhost').searchParams.get('error')).toBe('server_error');
  });

  test('is reachable with no auth cookie/header at all — it makes no authenticated write', async () => {
    // No x-test-user header, no cookies. If this were guarded by
    // authenticateToken it would 401; it must not be.
    const res = await request(buildApp())
      .post('/share-target')
      .attach('file', REAL_PDF, { filename: 'report.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(303);
  });
});

describe('POST /share-target field names', () => {
  // Nobody is signed in on this route. A text field named `a[500000000]` made
  // the body parser build a half-billion-slot array, and the "carried no file"
  // log line then stringified it: seconds of a frozen process per request.
  test.each(['a[100000000]', 'a[0]', 'a[b]', 'a[]'])('refuses a field named %s without building anything from it', async (name) => {
    const started = Date.now();
    const res = await request(buildApp()).post('/share-target').field(name, 'x');
    expect(res.status).toBe(303);
    expect(new URL(res.headers.location, 'http://localhost').searchParams.get('error')).toBe('server_error');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test('plain share fields (title, text, url) with no file still answer no_file', async () => {
    const res = await request(buildApp()).post('/share-target').field('title', 'Scan').field('text', 'hello').field('url', 'https://example.com');
    expect(new URL(res.headers.location, 'http://localhost').searchParams.get('error')).toBe('no_file');
  });
});

describe('GET /api/body-comp/share-staged/:id', () => {
  test('requires authentication', async () => {
    const stageRes = await request(buildApp())
      .post('/share-target')
      .attach('file', REAL_PDF, { filename: 'report.pdf', contentType: 'application/pdf' });
    const stagedId = new URL(stageRes.headers.location, 'http://localhost').searchParams.get('stagedId');

    const res = await request(buildApp()).get(`/api/body-comp/share-staged/${stagedId}`);
    expect(res.status).toBe(401);
  });

  test('an authenticated claim returns the staged bytes with the sniffed content-type', async () => {
    const stageRes = await request(buildApp())
      .post('/share-target')
      .attach('file', REAL_PDF, { filename: 'report.pdf', contentType: 'application/pdf' });
    const stagedId = new URL(stageRes.headers.location, 'http://localhost').searchParams.get('stagedId');

    const res = await request(buildApp())
      .get(`/api/body-comp/share-staged/${stagedId}`)
      .set('x-test-user', 'user-1');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(res.body)).toEqual(REAL_PDF);
  });

  test('is single-use: a second claim of the same id 404s', async () => {
    const stageRes = await request(buildApp())
      .post('/share-target')
      .attach('file', REAL_PDF, { filename: 'report.pdf', contentType: 'application/pdf' });
    const stagedId = new URL(stageRes.headers.location, 'http://localhost').searchParams.get('stagedId');

    const first = await request(buildApp())
      .get(`/api/body-comp/share-staged/${stagedId}`)
      .set('x-test-user', 'user-1');
    expect(first.status).toBe(200);

    const second = await request(buildApp())
      .get(`/api/body-comp/share-staged/${stagedId}`)
      .set('x-test-user', 'user-1');
    expect(second.status).toBe(404);
    expect(second.body.error.code).toBe('STAGED_UPLOAD_NOT_FOUND');
  });

  test('an unknown id 404s', async () => {
    __clearAllStagedForTests();
    const res = await request(buildApp())
      .get('/api/body-comp/share-staged/00000000-0000-0000-0000-000000000000')
      .set('x-test-user', 'user-1');
    expect(res.status).toBe(404);
  });

  // `res.set` throws on a control or non-Latin-1 character, and a throw in this
  // async handler used to be the end of the process.
  test.each([
    ['a control character', 'scan\u0000\u0007.pdf', 'scan__.pdf'],
    ['a line break', 'a\r\nSet-Cookie: x.pdf', 'a__Set-Cookie: x.pdf'],
    ['another alphabet', 'отчёт "1"\\.pdf', '_____ _1__.pdf'],
    ['half an emoji', 'scan\ud83d.pdf', 'scan_.pdf'],
  ])('a name with %s is handed over safely', async (_name, originalName, ascii) => {
    const id = stageFile({ buffer: REAL_PDF, mimeType: 'application/pdf', originalName });
    const res = await request(buildApp()).get(`/api/body-comp/share-staged/${id}`).set('x-test-user', 'user-1').timeout(3000);
    expect(res.status).toBe(200);
    const header = res.headers['content-disposition'];
    expect(header).toContain(`filename="${ascii}"`);
    const encoded = header.match(/filename\*=UTF-8''([A-Za-z0-9%._~!-]+)$/)[1];
    expect(decodeURIComponent(encoded)).toMatch(/\.pdf$/);
  });
});
