// Read one entry of an untrusted zip under a hard cap on its INFLATED size.
//
// Deflate packs a thousand to one, so the upload limit says nothing about how
// much memory an entry takes once opened. JSZip's own `async('string')` has no
// limit at all: a 306 KB upload took this process to 823 MB.
//
// Two checks, because the size in the zip's header is the sender's word:
//   1. a declared size over the cap is refused before anything is inflated;
//   2. zlib's `maxOutputLength` stops the inflate itself at the cap, so a
//      header that says "100 bytes" buys nothing.
// JSZip 3 keeps the compressed bytes and both facts on `entry._data`. If an
// upgrade moves them, `_data` reads as missing and every entry is refused,
// which the tests beside this catch.

import zlib from 'node:zlib';
import { promisify } from 'node:util';

const inflateRaw = promisify(zlib.inflateRaw);
const STORED = '\x00\x00';
const DEFLATED = '\x08\x00';

export class ZipEntryTooLargeError extends Error {
  constructor(name, maxBytes) {
    super(`zip entry "${name}" is larger than ${maxBytes} bytes once inflated`);
    this.name = 'ZipEntryTooLargeError';
    this.code = 'ZIP_ENTRY_TOO_LARGE';
  }
}

/**
 * @param {import('jszip').JSZipObject} entry - from a zip JSZip has LOADED.
 * @param {number} maxBytes - most inflated bytes to accept.
 * @returns {Promise<string>} the entry as UTF-8 text.
 * @throws {ZipEntryTooLargeError} past the cap; other errors for a broken entry.
 */
export async function readZipEntryText(entry, maxBytes) {
  const { uncompressedSize, compressedContent, compression } = entry._data || {};
  if (!Number.isFinite(uncompressedSize) || !compressedContent) {
    throw new Error(`zip entry "${entry.name}" cannot be read`);
  }
  if (uncompressedSize > maxBytes || maxBytes < 1) throw new ZipEntryTooLargeError(entry.name, maxBytes);

  let content;
  if (compression?.magic === STORED) {
    content = Buffer.from(compressedContent);
  } else if (compression?.magic === DEFLATED) {
    try {
      content = await inflateRaw(compressedContent, { maxOutputLength: maxBytes });
    } catch (error) {
      if (error?.code === 'ERR_BUFFER_TOO_LARGE') throw new ZipEntryTooLargeError(entry.name, maxBytes);
      throw error;
    }
  } else {
    throw new Error(`zip entry "${entry.name}" uses an unsupported compression`);
  }

  if (content.length > maxBytes) throw new ZipEntryTooLargeError(entry.name, maxBytes);
  return content.toString('utf8');
}
