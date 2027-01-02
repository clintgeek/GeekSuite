// A zip entry is read under a hard cap on its INFLATED size. A 306 KB upload
// whose manifest inflated to 300 MB took the process to 823 MB, with nobody
// signed in (POST /share-target sniffs the file before anything else).
import { describe, test, expect } from '@jest/globals';
import JSZip from 'jszip';
import { readZipEntryText, ZipEntryTooLargeError } from '../../lib/zipRead.js';
import { sniffUploadContentType, XLSX_MIME_TYPE } from '../../services/fileSniff.js';
import { parseBodyCompXlsx } from '../../services/bodyCompXlsxParser.js';

const MB = 1024 * 1024;
const MANIFEST = '[Content_Types].xml';
const build = async (files, compression = 'DEFLATE') => {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(files)) zip.file(name, text);
  return zip.generateAsync({ type: 'nodebuffer', compression });
};
/** Rewrite every copy of a declared inflated size (local and central header). */
const lieAboutSize = (buffer, from, to) => {
  const real = Buffer.alloc(4); real.writeUInt32LE(from);
  const lie = Buffer.alloc(4); lie.writeUInt32LE(to);
  const out = Buffer.from(buffer);
  let patched = 0;
  for (let i = out.indexOf(real); i >= 0; i = out.indexOf(real, i + 4)) { lie.copy(out, i); patched += 1; }
  expect(patched).toBeGreaterThanOrEqual(1);
  return out;
};

describe('readZipEntryText', () => {
  test.each(['DEFLATE', 'STORE'])('reads an ordinary %s entry', async (compression) => {
    const zip = await JSZip.loadAsync(await build({ a: 'héllo' }, compression));
    await expect(readZipEntryText(zip.file('a'), 100)).resolves.toBe('héllo');
  });

  test('refuses an entry that declares more than the cap', async () => {
    const zip = await JSZip.loadAsync(await build({ a: ' '.repeat(5000) }));
    await expect(readZipEntryText(zip.file('a'), 1000)).rejects.toThrow(ZipEntryTooLargeError);
  });

  test('refuses an entry that lies about its size, without inflating it all', async () => {
    const honest = await build({ a: ' '.repeat(5 * MB) });
    const zip = await JSZip.loadAsync(lieAboutSize(honest, 5 * MB, 100));
    await expect(readZipEntryText(zip.file('a'), 1000)).rejects.toThrow(ZipEntryTooLargeError);
  });
});

describe('the upload sniff', () => {
  const bomb = `spreadsheetml.sheet${' '.repeat(3 * MB)}`;

  test('a manifest that inflates past the cap is not a spreadsheet', async () => {
    await expect(sniffUploadContentType(await build({ [MANIFEST]: bomb }))).resolves.toBeNull();
  });

  test('nor is one whose header hides the size', async () => {
    const buffer = lieAboutSize(await build({ [MANIFEST]: bomb }), bomb.length, 50);
    await expect(sniffUploadContentType(buffer)).resolves.toBeNull();
  });

  test('a small one still is', async () => {
    await expect(sniffUploadContentType(await build({ [MANIFEST]: 'spreadsheetml.sheet' }))).resolves.toBe(XLSX_MIME_TYPE);
  });
});

describe('the spreadsheet parser', () => {
  test('refuses a worksheet that inflates past the cap', async () => {
    const buffer = await build({ 'xl/worksheets/sheet1.xml': `<worksheet>${' '.repeat(11 * MB)}</worksheet>` });
    await expect(parseBodyCompXlsx(buffer)).rejects.toThrow(ZipEntryTooLargeError);
  });

  test('refuses a workbook whose parts are each allowed but too large together', async () => {
    const buffer = await build({
      'xl/workbook.xml': `<workbook><sheets><sheet r:id="r1"/></sheets>${' '.repeat(7 * MB)}</workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships>${' '.repeat(7 * MB)}</Relationships>`,
      'xl/worksheets/sheet1.xml': '<worksheet/>',
    });
    await expect(parseBodyCompXlsx(buffer)).rejects.toThrow(ZipEntryTooLargeError);
  });
});
