// The PDF library, behind one small door (READING_SPEC R5). This module is
// imported only when a PDF is first opened, so nobody pays for it until then.
// Only the drawing core and its worker are loaded: never the viewer's
// scripting manager or the sandbox.
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDF_OPTIONS } from './pdfOptions.js';

GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Open a PDF from its bytes.
 * @param {Uint8Array} data
 * @returns {Promise<{ pages: number, size(n): Promise<{ width: number, height: number }>, draw(n, canvas, pixelsWide): Promise<void>, close(): void }>}
 */
export async function openPdf(data) {
  const task = getDocument({ data, ...PDF_OPTIONS });
  const doc = await task.promise;
  const pageOf = (n) => doc.getPage(n);
  return {
    pages: doc.numPages,
    /** A page's own size, in PDF points, upright. */
    async size(n) {
      const v = (await pageOf(n)).getViewport({ scale: 1 });
      return { width: v.width, height: v.height };
    },
    /** Draw page `n` onto `canvas`, `pixelsWide` device pixels wide. */
    async draw(n, canvas, pixelsWide) {
      const page = await pageOf(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: pixelsWide / base.width });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
    },
    close() { task.destroy().catch(() => {}); },
  };
}
