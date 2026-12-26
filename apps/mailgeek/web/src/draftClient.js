// The browser's side of drafts (DRAFTS_SPEC §3, §4, §7, §8, §10, [N3], [N4]):
// the three /api/drafts calls, and the autosave that decides WHEN Compose
// saves. The server finds a draft by its draftId; nothing here ever holds a
// UID as a reference to a draft's content.

export const AUTOSAVE_MS = 3000;

/** @param {{ get: Function, put: Function, delete: Function }} http  the axios instance from api.js */
export function createDraftClient(http) {
  return {
    /**
     * PUT /api/drafts/:draftId. Always resolves:
     *   { ok: true, savedAt, cleaned }
     *   { ok: false, kind: 'closed', reason }   sent or discarded: never save this draft again
     *   { ok: false, kind: 'too_long' }         413: not retried until the next edit ([N4])
     *   { ok: false, kind: 'invalid', code }    the form cannot be saved as it is (e.g. a half-typed address)
     *   { ok: false, kind: 'failed' }           no answer, or the mail server is unreachable
     */
    async save(draftId, fields) {
      try {
        const { data } = await http.put(`/drafts/${encodeURIComponent(draftId)}`, fields);
        return { ok: true, savedAt: data?.savedAt || null, cleaned: data?.cleaned !== false };
      } catch (err) {
        const status = err?.response?.status;
        const error = err?.response?.data?.error;
        if (status === 409 && error === 'draft_closed') return { ok: false, kind: 'closed', reason: err.response.data.reason === 'discarded' ? 'discarded' : 'sent' };
        if (status === 413) return { ok: false, kind: 'too_long' };
        if (status === 400 && typeof error === 'string') return { ok: false, kind: 'invalid', code: error };
        return { ok: false, kind: 'failed' };
      }
    },

    /** DELETE /api/drafts/:draftId → true when the draft is now in Trash (or was never saved). */
    async discard(draftId, foreignUid) {
      try {
        await http.delete(`/drafts/${encodeURIComponent(draftId)}`, foreignUid ? { params: { uid: foreignUid } } : undefined);
        return true;
      } catch {
        return false;
      }
    },

    /** GET /api/drafts/open → the fields Compose starts from (§8). Throws when it cannot be read. */
    async open(folder, uid) {
      const { data } = await http.get('/drafts/open', { params: { folder, uid } });
      return data;
    },
  };
}

/**
 * When one Compose saves its draft (§4):
 *   - 3 seconds after the last edit, and at once on flush() (Compose closed,
 *     page hidden). Never per keystroke, and never for a Compose that was not
 *     edited: nothing is scheduled until edited() is called.
 *   - Every edit is first written to the local copy (§10), which is removed
 *     only when the server confirms a save at least that new, when the draft
 *     is closed (409), or when the mail is sent.
 *   - A failed save is tried again on the next edit or flush. A 413 is NOT:
 *     nothing more is sent until the next edit ([N4]).
 *   - pause() while Send or Discard is in flight; stop() for good.
 *
 * @param {{
 *   draftId: string,
 *   client: { save: (draftId: string, fields: object) => Promise<object> },
 *   local: { put: Function, remove: Function },
 *   onStatus?: (status: { kind: 'idle'|'saving'|'saved'|'failed'|'too_long'|'closed', at?: number, reason?: string }) => void,
 *   delayMs?: number, now?: () => number,
 * }} opts
 */
export function createAutosave({ draftId, client, local, onStatus, delayMs = AUTOSAVE_MS, now = Date.now }) {
  let pending = null; // { fields, updatedAt }: the newest edit the server has not confirmed
  let timer = null;
  let saving = false;
  let again = false; // an edit or flush arrived while a save was in flight
  let paused = false;
  let stopped = false;
  let blocked = false; // 413: wait for the next edit

  const say = (status) => onStatus?.(status);
  const clearTimer = () => { clearTimeout(timer); timer = null; };

  async function save() {
    if (stopped || paused || !pending || blocked) return;
    if (saving) { again = true; return; }
    clearTimer();
    saving = true;
    const sent = pending;
    say({ kind: 'saving' });
    const out = await client.save(draftId, sent.fields);
    saving = false;
    if (stopped) return;
    if (out.ok) {
      if (pending === sent) {
        pending = null;
        local.remove(draftId); // the server has this edit: the local copy has done its job
      }
      say({ kind: 'saved', at: now() });
    } else if (out.kind === 'closed') {
      stopped = true;
      pending = null;
      clearTimer();
      local.remove(draftId);
      say({ kind: 'closed', reason: out.reason });
      return;
    } else if (out.kind === 'too_long') {
      blocked = pending === sent; // a newer edit gets its one try
      say({ kind: 'too_long' });
    } else {
      say({ kind: 'failed' }); // the local copy is still safe; the next edit or flush tries again
    }
    if (again) {
      again = false;
      if (pending && pending !== sent) save();
    }
  }

  return {
    /** The person changed something. `fields` is the whole draft as it now stands. */
    edited(fields) {
      if (stopped) return;
      pending = { fields, updatedAt: now() };
      blocked = false;
      local.put({ draftId, fields, updatedAt: pending.updatedAt });
      clearTimer();
      if (!paused) timer = setTimeout(save, delayMs);
    },
    /** Save now if there is anything unsaved (Compose closed, page hidden). */
    flush() {
      if (pending && !stopped && !paused && !blocked) {
        if (saving) again = true;
        else save();
      }
    },
    /** Send or Discard was pressed: no save may start until resume(). */
    pause() {
      paused = true;
      clearTimer();
    },
    /** Nothing went out after all: carry on, and save what was edited meanwhile. */
    resume() {
      if (stopped) return;
      paused = false;
      if (pending && !blocked) timer = setTimeout(save, delayMs);
    },
    /** Sent or discarded: never save again, and drop the local copy. */
    stop() {
      stopped = true;
      pending = null;
      clearTimer();
      local.remove(draftId);
    },
    hasUnsaved: () => Boolean(pending),
  };
}

/** The status line under Compose (§4, [N3], [N4]), or '' when there is nothing to say. */
export function statusText(status, { files = 0 } = {}) {
  const time = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  switch (status?.kind) {
    case 'saving': return 'Saving…';
    case 'saved': return `Saved ${time(status.at)}${files > 0 ? ' · attached files not saved' : ''}`;
    case 'failed': return 'Not saved — will retry';
    case 'too_long': return 'Too long to save to the server · kept on this device';
    case 'closed': return status.reason === 'discarded' ? 'Discarded' : 'Sent';
    default: return '';
  }
}
