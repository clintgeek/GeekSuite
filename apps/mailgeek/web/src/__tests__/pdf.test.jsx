// PDFs open in the app (READING_SPEC R5). The library itself cannot draw in
// jsdom, so it is stood in for here; that it really draws, and runs no script
// from a PDF, was checked in a real browser (see the spec's "As built").
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { PDF_OPTIONS, PAGES_KEPT, PAGE_MAX_PIXELS_WIDE, drawWidth, pagesToDrop } from '../pdfOptions.js';
import engineSource from '../pdfEngine.js?raw';
import viewerSource from '../PdfViewer.jsx?raw';

const got = { calls: [], fail: null };
vi.mock('../api.js', () => ({
  downloadAttachment: vi.fn(async (...args) => { got.calls.push(args); if (got.fail) throw got.fail; return new Blob([new Uint8Array([37, 80, 68, 70, 45])]); }),
}));
const { default: Attachments } = await import('../Attachments.jsx');

const FILES = [
  { index: 0, filename: 'bill.pdf', contentType: 'application/pdf', size: 2048, preview: 'pdf' },
  // Called a PDF by its sender; the server did not mark it (its bytes are not one, or it is too large).
  { index: 1, filename: 'fake.pdf', contentType: 'application/pdf', size: 99 },
  { index: 2, filename: 'notes.txt', contentType: 'text/plain', size: 10 },
];
/** A stand-in for pdfEngine.js that records what it is asked to do. */
function fakeEngine({ pages = 3, fail = false } = {}) {
  const log = { loads: 0, opened: [], drawn: [], closed: 0 };
  const engine = vi.fn(async () => {
    log.loads += 1;
    return { openPdf: async (data) => {
      log.opened.push(data);
      if (fail) throw new Error('not a pdf');
      return { pages, size: async () => ({ width: 612, height: 792 }), draw: async (n, canvas, wide) => { log.drawn.push([n, wide]); canvas.width = wide; }, close: () => { log.closed += 1; } };
    } };
  });
  return { engine, log };
}
// What is in view is the browser's to say. Here every page handed to the observer is in view at once.
class AllInView {
  constructor(cb) { this.cb = cb; }
  observe(target) { this.cb([{ target, isIntersecting: true }]); }
  unobserve() {}
  disconnect() {}
}
const realObserver = window.IntersectionObserver;
afterAll(() => { window.IntersectionObserver = realObserver; });
beforeEach(() => {
  window.IntersectionObserver = AllInView;
  got.calls = []; got.fail = null;
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('how a PDF is opened', () => {
  test('nothing is fetched by the library, no XFA, the file is handed over whole', () => {
    expect(PDF_OPTIONS).toMatchObject({ enableXfa: false, useWorkerFetch: false, useWasm: false, disableRange: true, disableStream: true, disableAutoFetch: true });
    expect(Object.isFrozen(PDF_OPTIONS)).toBe(true);
    for (const key of ['url', 'cMapUrl', 'standardFontDataUrl', 'wasmUrl', 'iccUrl']) expect(PDF_OPTIONS).not.toHaveProperty(key);
  });
  test('only the drawing core and its worker are loaded: never the script sandbox or the viewer\'s scripting', () => {
    const imports = [...engineSource.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['./pdfOptions.js', 'pdfjs-dist', 'pdfjs-dist/build/pdf.worker.min.mjs?url']);
    // The code, with its comments taken out (they say what is NOT loaded, in these very words).
    const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    for (const src of [engineSource, viewerSource]) expect(code(src)).not.toMatch(/sandbox|quickjs|scripting|pdf_viewer|\beval\b/i);
    expect(engineSource).toMatch(/getDocument\(\{ data, \.\.\.PDF_OPTIONS \}\)/);
    // The library is asked for when a PDF is opened, not when the app starts.
    expect(viewerSource).toMatch(/const loadEngine = \(\) => import\('\.\/pdfEngine\.js'\)/);
    expect(viewerSource).not.toMatch(/^import .*pdfEngine/m);
  });
  test('a page is drawn sharp but never wider than the cap; far pages give their drawing back', () => {
    expect(drawWidth(400, 2.625)).toBe(1050);
    expect(drawWidth(400, 1)).toBe(400);
    expect(drawWidth(1400, 3)).toBe(PAGE_MAX_PIXELS_WIDE);
    expect(drawWidth(0, undefined)).toBe(1);
    expect(pagesToDrop([1, 2, 3], 4)).toEqual([]);
    expect(pagesToDrop([1, 2, 3, 4, 5, 6], 7)).toEqual([1]);
    expect(pagesToDrop([1, 2, 3, 4, 5, 6, 40], 41, PAGES_KEPT)).toEqual([1, 2]);
  });
});

test('a file the server marks as a PDF can be opened and still downloaded; one it does not mark is download only', () => {
  render(<Attachments folder="INBOX" uid={7} files={FILES} pdfEngine={fakeEngine().engine} />);
  expect(screen.getByRole('button', { name: 'Open bill.pdf, 2 KB' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download bill.pdf' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Open fake\.pdf/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Download fake\.pdf/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Open notes/ })).toBeNull();
});

test('the library is not loaded until a PDF is opened; then the bytes come through the download route and the pages are drawn', async () => {
  const { engine, log } = fakeEngine();
  render(<Attachments folder="INBOX" uid={7} files={FILES} pdfEngine={engine} />);
  expect(engine).not.toHaveBeenCalled();
  expect(got.calls).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: /Open bill\.pdf/ }));
  const viewer = await screen.findByRole('dialog');
  expect(viewer).toHaveAttribute('aria-label', 'PDF: bill.pdf');
  await within(viewer).findByRole('img', { name: 'Page 1 of 3' });
  expect(log.loads).toBe(1);
  expect(got.calls).toEqual([['INBOX', 7, 0]]);
  expect(log.opened[0]).toBeInstanceOf(Uint8Array);
  expect([...log.opened[0]]).toEqual([37, 80, 68, 70, 45]);
  expect(within(viewer).getAllByRole('img')).toHaveLength(3);
  await waitFor(() => expect(log.drawn.map(([n]) => n)).toEqual([1, 2, 3]));
});

test('Larger draws the pages again; Close gives the file back and the viewer goes', async () => {
  const { engine, log } = fakeEngine({ pages: 1 });
  render(<Attachments folder="INBOX" uid={7} files={FILES} pdfEngine={engine} />);
  fireEvent.click(screen.getByRole('button', { name: /Open bill\.pdf/ }));
  const viewer = await screen.findByRole('dialog');
  await within(viewer).findByRole('img', { name: 'Page 1 of 1' });
  expect(within(viewer).getByLabelText('Smaller')).toBeDisabled();
  fireEvent.click(within(viewer).getByLabelText('Larger'));
  expect(within(viewer).getByLabelText('Smaller')).not.toBeDisabled();
  fireEvent.click(within(viewer).getByLabelText('Close PDF'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(log.closed).toBe(1);
});

test('a PDF that cannot be read says so and offers the download; Download in the viewer saves the file', async () => {
  const { engine } = fakeEngine({ fail: true });
  render(<Attachments folder="INBOX" uid={7} files={FILES} pdfEngine={engine} />);
  fireEvent.click(screen.getByRole('button', { name: /Open bill\.pdf/ }));
  const viewer = await screen.findByRole('dialog');
  expect(await within(viewer).findByRole('alert')).toHaveTextContent('This PDF could not be shown here.');
  got.calls = [];
  fireEvent.click(within(viewer).getByRole('button', { name: 'Download it instead' }));
  await waitFor(() => expect(got.calls).toEqual([['INBOX', 7, 0]]));
});

test('bytes that cannot be fetched: the same line, not a blank screen', async () => {
  got.fail = Object.assign(new Error('gone'), { response: { status: 404 } });
  render(<Attachments folder="INBOX" uid={7} files={FILES} pdfEngine={fakeEngine().engine} />);
  fireEvent.click(screen.getByRole('button', { name: /Open bill\.pdf/ }));
  expect(await within(await screen.findByRole('dialog')).findByRole('alert')).toHaveTextContent('could not be shown');
});
