// Bulk actions in words, and the bulk API call: every UID accounted for.
import { BULK_ACTIONS, bulkErrorText, bulkSummary, goneUids, keptUids } from '../bulk.js';

vi.mock('@geeksuite/auth', () => ({ setupAxiosInterceptors: vi.fn() }));
const { api, bulkAction, BULK_MAX } = await import('../api.js');

const gone = (uid) => ({ uid, error: 'not_found' });
const stuck = (uid) => ({ uid, error: 'move_failed' });

describe('bulkSummary', () => {
  it('all done: one plain line, not an error', () => {
    expect(bulkSummary('trash', { done: [1, 2, 3], failed: [] })).toEqual({ text: '3 moved to Trash.', failed: false });
    expect(bulkSummary('read', { done: [1], failed: [] })).toEqual({ text: '1 marked read.', failed: false });
    expect(bulkSummary('notJunk', { done: [1, 2], failed: [] }).text).toBe('2 moved to the Inbox.');
  });

  it('part done: says how many were, how many were not, and how many were already gone', () => {
    expect(bulkSummary('archive', { done: [1, 2], failed: [stuck(3), gone(4), gone(5)] }))
      .toEqual({ text: '2 archived. 1 could not be archived. 2 were already gone.', failed: true });
    expect(bulkSummary('flag', { done: [1], failed: [gone(2)] }).text).toBe('1 flagged. 1 was already gone.');
  });

  it('nothing done: never reads as a success', () => {
    expect(bulkSummary('junk', { done: [], failed: [stuck(1), stuck(2)] })).toEqual({ text: 'None of the 2 could be moved to Spam.', failed: true });
    expect(bulkSummary('trash', { done: [], failed: [stuck(1)] }).text).toBe('1 could not be moved to Trash.');
    expect(bulkSummary('unread', { done: [], failed: [gone(1), gone(2)] })).toEqual({ text: '2 were already gone.', failed: true });
  });

  it('no action deletes: every move names a folder kind, never a folder path', () => {
    for (const [kind, a] of Object.entries(BULK_ACTIONS)) {
      expect(JSON.stringify(a.body), kind).not.toMatch(/delete|expunge/i);
      if (a.moves) expect(['move', 'not-junk']).toContain(a.body.action);
    }
    expect(Object.values(BULK_ACTIONS).filter((a) => a.body.action === 'move').map((a) => a.body.to).sort()).toEqual(['archive', 'inbox', 'junk', 'trash']);
  });

  it('goneUids and keptUids split the failures', () => {
    const failed = [gone(1), stuck(2), { uid: 3, error: 'not_tried' }];
    expect(goneUids(failed)).toEqual([1]);
    expect(keptUids(failed)).toEqual([2, 3]);
  });
});

describe('bulkErrorText', () => {
  const res = (status, error) => ({ response: { status, data: { error } } });
  it('a refusal changed nothing; no answer or a 5xx may have', () => {
    expect(bulkErrorText(res(501, 'move_not_supported'))).toEqual({ text: "This mail server doesn't support moving messages.", unknown: false });
    expect(bulkErrorText(res(409, 'no_target_folder')).unknown).toBe(false);
    expect(bulkErrorText(res(404, 'no_such_folder')).unknown).toBe(false);
    expect(bulkErrorText(res(400, 'too_many_uids')).text).toBe('That is too many messages at once.');
    expect(bulkErrorText(res(400, 'same_folder')).unknown).toBe(false);
    expect(bulkErrorText(res(403, 'not_owner'))).toEqual({ text: 'This mailbox belongs to someone else.', unknown: false });
    expect(bulkErrorText(res(502, 'x'))).toEqual({ text: 'Could not reach the mail server.', unknown: true });
    expect(bulkErrorText(res(500, 'x')).unknown).toBe(true);
    expect(bulkErrorText(new Error('Network Error'))).toEqual({ text: 'Offline or the server is unreachable.', unknown: true });
  });
});

describe('bulkAction', () => {
  afterEach(() => vi.restoreAllMocks());

  it('posts the action and the UIDs to the folder, and passes the answer on', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { ok: false, done: [1, 3], failed: [gone(2)], folder: 'Papierkorb' } });
    const out = await bulkAction('Projects/2026 old', [1, 2, 3], { action: 'move', to: 'trash' });
    expect(post).toHaveBeenCalledWith('/folders/Projects%2F2026%20old/bulk', { action: 'move', to: 'trash', uids: [1, 2, 3] });
    expect(out).toEqual({ done: [1, 3], failed: [gone(2)], folder: 'Papierkorb' });
  });

  it('a move passes on where the messages went, for the ones the server named and that were done; none are made up', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ data: { ok: false, done: [1, 3], failed: [gone(2)], folder: 'Papierkorb', uidMap: { 1: 41, 2: 42, 3: 'x', 99: 7 } } });
    expect(await bulkAction('INBOX', [1, 2, 3], { action: 'move', to: 'trash' })).toEqual({ done: [1, 3], failed: [gone(2)], folder: 'Papierkorb', uidMap: { 1: 41 } });
    vi.spyOn(api, 'post').mockResolvedValue({ data: { ok: true, done: [1], failed: [], folder: 'Papierkorb', uidMap: { 1: 41 }, uidValidity: '4242' } });
    expect(await bulkAction('INBOX', [1], { action: 'move', to: 'trash' })).toEqual({ done: [1], failed: [], folder: 'Papierkorb', uidMap: { 1: 41 }, uidValidity: '4242' });
    vi.spyOn(api, 'post').mockResolvedValue({ data: { ok: true, done: [1], failed: [], folder: 'Papierkorb', uidMap: { 1: 41 }, uidValidity: 4242 } });
    expect(await bulkAction('INBOX', [1], { action: 'move', to: 'trash' })).toEqual({ done: [1], failed: [], folder: 'Papierkorb', uidMap: { 1: 41 } });
    vi.spyOn(api, 'post').mockResolvedValue({ data: { ok: true, done: [1], failed: [], folder: 'Papierkorb', uidMap: 'nope' } });
    expect(await bulkAction('INBOX', [1], { action: 'move', to: 'trash' })).toEqual({ done: [1], failed: [], folder: 'Papierkorb' });
  });

  it('a UID the server says nothing about is failed, and one it never asked about is ignored', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ data: { done: [1, 99], failed: [{ uid: 98, error: 'x' }] } });
    expect(await bulkAction('INBOX', [1, 2], { action: 'seen', seen: true })).toEqual({ done: [1], failed: [{ uid: 2, error: 'unknown' }] });
    vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
    expect(await bulkAction('INBOX', [1], { action: 'seen', seen: true })).toEqual({ done: [], failed: [{ uid: 1, error: 'unknown' }] });
  });

  it('more than the server takes at once goes in parts; a later part failing fails only what was never sent', async () => {
    const uids = Array.from({ length: BULK_MAX + 2 }, (_, i) => i + 1);
    const post = vi.spyOn(api, 'post')
      .mockImplementationOnce(async (url, body) => ({ data: { done: body.uids, failed: [] } }))
      .mockRejectedValueOnce(new Error('Network Error'));
    const out = await bulkAction('INBOX', uids, { action: 'flag', flagged: true });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0][1].uids).toHaveLength(BULK_MAX);
    expect(out.done).toHaveLength(BULK_MAX);
    expect(out.failed).toEqual([{ uid: BULK_MAX + 1, error: 'not_tried' }, { uid: BULK_MAX + 2, error: 'not_tried' }]);
  });

  it('the first call failing rejects: nothing is known to have changed', async () => {
    vi.spyOn(api, 'post').mockRejectedValue({ response: { status: 501, data: { error: 'move_not_supported' } } });
    await expect(bulkAction('INBOX', [1], { action: 'move', to: 'trash' })).rejects.toMatchObject({ response: { status: 501 } });
  });
});
