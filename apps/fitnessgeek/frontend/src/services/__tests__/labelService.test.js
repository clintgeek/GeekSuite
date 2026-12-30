import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

const refreshSession = vi.fn();
vi.mock('@geeksuite/auth', () => ({
  csrfHeaders: () => ({ 'X-CSRF-Token': 't' }),
  refreshSession: (...a) => refreshSession(...a),
}));

const { readLabel, saveLabelFood, markLabelLogged, READ_TIMEOUT_MS } = await import('../labelService.js');
const { errorMessage, TIMEOUT_MESSAGE } = await import('../../utils/errorMessage.js');

const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const photo = new Blob(['x'], { type: 'image/jpeg' });
/** A request that only ends when it is aborted, like a real one. */
const hang = (url, { signal }) => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
});

beforeEach(() => {
  refreshSession.mockReset();
  global.fetch = vi.fn();
});
afterEach(() => vi.useRealTimers());

describe('readLabel', () => {
  test('sends the photo and the barcode as multipart, with the CSRF header', async () => {
    fetch.mockResolvedValue(res(200, { success: true, data: { status: 'read' } }));
    expect(await readLabel(photo, { barcode: '049000028904' })).toEqual({ status: 'read' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/foods/label');
    expect(init.headers).toEqual({ 'X-CSRF-Token': 't' });
    expect(init.body.get('barcode')).toBe('049000028904');
    expect(init.body.get('file')).toBeTruthy();
  });

  test('an expired sign-in is refreshed once and the photo sent again', async () => {
    fetch.mockResolvedValueOnce(res(401, {})).mockResolvedValueOnce(res(200, { success: true, data: { status: 'read' } }));
    await readLabel(photo);
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  test('Cancel aborts the request itself', async () => {
    fetch.mockImplementation(hang);
    const control = new AbortController();
    const reading = readLabel(photo, { signal: control.signal });
    control.abort();
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });

  test('gives up after a minute, and says it took too long', async () => {
    vi.useFakeTimers();
    fetch.mockImplementation(hang);
    const reading = readLabel(photo).catch((e) => e);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    expect(errorMessage(await reading, 'x')).toBe(TIMEOUT_MESSAGE);
  });

  test('a refusal keeps the server’s words', async () => {
    fetch.mockResolvedValue(res(413, { success: false, error: { message: 'That photo is too big. Try taking it again.' } }));
    expect(errorMessage(await readLabel(photo).catch((e) => e), 'x')).toBe('That photo is too big. Try taking it again.');
  });
});

describe('saveLabelFood and markLabelLogged', () => {
  test('a taken barcode is an answer, with the food that has it', async () => {
    fetch.mockResolvedValue(res(409, { success: false, error: { code: 'BARCODE_TAKEN', message: 'Taken' }, data: { food: { id: 'f1' } } }));
    expect(await saveLabelFood({ name: 'x' })).toEqual({ taken: { message: 'Taken', food: { id: 'f1' } } });
  });

  test('a saved food comes back; anything else is an error', async () => {
    fetch.mockResolvedValueOnce(res(201, { success: true, data: { food: { id: 'f2' } } }));
    expect(await saveLabelFood({ name: 'x' })).toEqual({ food: { id: 'f2' } });
    fetch.mockResolvedValueOnce(res(400, { success: false, error: { message: 'Give the food a name.' } }));
    expect(errorMessage(await saveLabelFood({}).catch((e) => e), 'x')).toBe('Give the food a name.');
  });

  test('marks the entries of that food', async () => {
    fetch.mockResolvedValue(res(200, { success: true, data: { marked: 1 } }));
    await markLabelLogged('f2', ['l1']);
    expect(fetch.mock.calls[0][0]).toBe('/api/foods/from-label/f2/logged');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ logIds: ['l1'] });
  });
});
