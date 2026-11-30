/**
 * The library kept on this device (DOCS/OFFLINE_PLAN.md A5, 2026-11-30).
 *
 * NoteGeek read everything from the gateway into memory, so with the server
 * down it had no list, no tags and no notes. This keeps three kinds of record
 * in the saved copy:
 *
 *   'library'    { rows, tags, kept, readAt }
 *                rows  every active note's list row (no body)
 *                tags  the `noteTags` answer
 *                kept  { [id]: { updatedAt, chars } } — whose body is on the device
 *   'note:<id>'  the note as `note(id)` answers it, body included
 *   'opened'     { [id]: ms } — when a note was last opened here
 *
 * and works out from them, on the device, what the gateway would have
 * answered: a list (`localNotes`), and which bodies to keep (`bodiesToKeep`).
 *
 * ## Which bodies are kept
 *
 * - A locked or encrypted note: never (decision D6). Its row is kept, so it
 *   is in the list; it opens only when the server can be reached.
 * - A typed note: always. They are at most 100 000 characters.
 * - A sketch (up to 5 MB each): when it is pinned, or was changed or opened
 *   in the last SKETCH_KEEP_DAYS days, newest first, until
 *   SKETCH_BUDGET_CHARS is used (decision D2). The rest show in the list and
 *   say "not on this device" when opened without the server.
 *
 * Pure functions plus `syncLibrary`, which takes its client and store as
 * arguments: no React, no module state.
 */
import { gql } from '@apollo/client';
import { normalizeTag } from '@geeksuite/tags';
import { GET_NOTE_BY_ID, NOTE_LIST_FIELDS } from '../graphql/queries';

export const LIBRARY_KEY = 'library';
export const OPENED_KEY = 'opened';
export const noteKey = (id) => `note:${id}`;

export const SKETCH_KEEP_DAYS = 90;
export const SKETCH_BUDGET_CHARS = 300_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const READ_TIMEOUT_MS = 30000;
/** How long a screen's read of one note may hang before it counts as failed (a sketch is up to 5 MB). */
export const NOTE_READ_TIMEOUT_MS = 30000;
/** How long the editor waits for the server before it opens the copy it has. */
export const SEED_WAIT_MS = 4000;

/** The note types whose body is a drawing: megabytes, so rationed. */
const SKETCH_TYPES = new Set(['handwritten', 'mindmap']);
export const isSketch = (row) => SKETCH_TYPES.has(row?.type);
export const isSealed = (row) => Boolean(row?.isLocked || row?.isEncrypted);

/** Every active note's row, with the two flags the list rows do not carry. */
export const LIBRARY_ROWS = gql`
    query LibraryRows {
        notes {
            ${NOTE_LIST_FIELDS}
            isLocked
            isEncrypted
        }
        noteTags
    }
`;

const time = (value) => {
  const ms = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(ms) ? ms : 0;
};

/**
 * The ids whose body belongs on the device, in the order to fetch them:
 * typed notes first (small, and all of them), then sketches by the rule
 * above. `sizes` ({ [id]: chars }) is what is already known about sketch
 * sizes; an unknown sketch counts as nothing until it has been fetched, and
 * `syncLibrary` stops adding sketches once the budget is spent.
 */
export function bodiesToKeep({ rows, opened = {}, now = Date.now(), sizes = {} }) {
  const typed = [];
  const sketches = [];
  for (const row of rows || []) {
    if (!row?.id || isSealed(row)) continue;
    if (!isSketch(row)) {
      typed.push(row.id);
      continue;
    }
    const last = Math.max(time(row.updatedAt), Number(opened[row.id]) || 0);
    const recent = now - last <= SKETCH_KEEP_DAYS * DAY_MS;
    if (row.pinned || recent) sketches.push({ id: row.id, pinned: Boolean(row.pinned), last });
  }
  sketches.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.last - a.last));
  const kept = [];
  let used = 0;
  for (const sketch of sketches) {
    const chars = Number(sizes[sketch.id]) || 0;
    if (used + chars > SKETCH_BUDGET_CHARS) continue;
    used += chars;
    kept.push(sketch.id);
  }
  return [...typed, ...kept];
}

const tagsOf = (row) => (row?.tags || []).map((t) => normalizeTag(t)).filter(Boolean);
const inSubtree = (tag, root) => tag === root || tag.startsWith(`${root}/`);

/**
 * What `notes` / `notesPage` would answer for these arguments, from the rows
 * on the device: the same filter (tag, prefix, under, notUnder, type) and the
 * same order (pinned first, then the sort key, then id) as the gateway's
 * `listFilter` and `notesPage` (noteLists.js). `first`/`after` are ignored:
 * the device holds every row, so there is nothing to page.
 */
export function localNotes(rows, { tag, prefix, under, notUnder, type, sort, limit } = {}) {
  const wantTag = normalizeTag(tag || '');
  const wantUnder = normalizeTag(under || '');
  const wantPrefix = prefix ? normalizeTag(prefix) + (/\/\s*$/.test(prefix) ? '/' : '') : '';
  const outside = (notUnder || []).map((t) => normalizeTag(t)).filter(Boolean);

  const list = (rows || []).filter((row) => {
    if (type && row.type !== type) return false;
    const tags = tagsOf(row);
    if (wantTag && !tags.includes(wantTag)) return false;
    if (wantPrefix && !tags.some((t) => t.startsWith(wantPrefix))) return false;
    if (wantUnder && !tags.some((t) => inSubtree(t, wantUnder))) return false;
    if (outside.length && tags.some((t) => outside.some((root) => inSubtree(t, root)))) return false;
    return true;
  });

  const [key, direction] = String(sort || 'updatedAt_desc').toLowerCase().split('_');
  const dir = direction === 'asc' ? 1 : -1;
  const byTitle = key === 'title';
  const field = key === 'createdat' ? 'createdAt' : 'updatedAt';
  list.sort((a, b) => {
    const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pin) return pin;
    const main = byTitle
      ? String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' })
      : time(a[field]) - time(b[field]);
    if (main) return main * dir;
    return String(a.id).localeCompare(String(b.id)) * dir;
  });
  return limit && limit > 0 ? list.slice(0, limit) : list;
}

/** The fields a kept note carries: exactly what GET_NOTE_BY_ID selects. */
export function noteRecord(note) {
  return {
    __typename: 'Note',
    id: String(note.id),
    title: note.title ?? '',
    content: note.content ?? '',
    type: note.type ?? 'markdown',
    tags: Array.isArray(note.tags) ? [...note.tags] : [],
    isLocked: Boolean(note.isLocked),
    isEncrypted: Boolean(note.isEncrypted),
    pinned: Boolean(note.pinned),
    pinnedAt: note.pinnedAt ?? null,
    createdAt: note.createdAt ?? null,
    updatedAt: note.updatedAt ?? null,
  };
}

/**
 * Bring the device's library up to date with the server.
 *
 * Reads every row (no bodies) and the tags; then fetches the body of each
 * note that should be kept and whose `updatedAt` differs from the copy here;
 * then removes the bodies of notes that are gone, archived, sealed, or no
 * longer kept. One request at a time. The rows are saved as soon as they
 * arrive, so the list is current even if a body fetch fails later; the first
 * failure ends the pass with what it has.
 *
 * @returns {Promise<{ ok: boolean, library: object|null, fetched: number, removed: number }>}
 */
export async function syncLibrary({ client, copy, now = () => Date.now(), cancelled = () => false }) {
  const out = { ok: false, library: null, fetched: 0, removed: 0 };
  if (!client || !copy) return out;
  const read = (query, variables) =>
    client.query({ query, variables, fetchPolicy: 'no-cache', context: { timeoutMs: READ_TIMEOUT_MS } });

  let library;
  try {
    const { data } = await read(LIBRARY_ROWS);
    if (!Array.isArray(data?.notes)) return out;
    const previous = (await copy.get(LIBRARY_KEY))?.value;
    library = {
      // A locked or encrypted note keeps its row but no text at all: the
      // gateway already answers a null preview for them, and the device does
      // not rely on that.
      rows: data.notes.map(({ __typename, ...row }) => (isSealed(row) ? { ...row, preview: null } : row)),
      tags: Array.isArray(data.noteTags) ? data.noteTags : [],
      kept: { ...(previous?.kept || {}) },
      readAt: now(),
    };
    await copy.put(LIBRARY_KEY, library);
    out.library = library;
  } catch {
    return out;
  }
  if (cancelled()) return out;

  const { rows, kept } = library;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const opened = (await copy.get(OPENED_KEY))?.value || {};
  const sizes = Object.fromEntries(Object.entries(kept).map(([id, k]) => [id, k.chars]));
  const wanted = bodiesToKeep({ rows, opened, now: now(), sizes });
  const wantedSet = new Set(wanted);

  // Bodies that no longer belong here go first: they free the budget.
  for (const id of Object.keys(kept)) {
    if (wantedSet.has(id)) continue;
    await copy.remove(noteKey(id));
    delete kept[id];
    out.removed += 1;
  }

  let sketchChars = Object.entries(kept).reduce((sum, [id, k]) => sum + (isSketch(byId.get(id)) ? k.chars || 0 : 0), 0);
  try {
    for (const id of wanted) {
      if (cancelled()) break;
      const row = byId.get(id);
      const have = kept[id];
      if (have && have.updatedAt === (row.updatedAt ?? null)) continue;
      if (isSketch(row) && !have && sketchChars >= SKETCH_BUDGET_CHARS) continue;

      const { data } = await read(GET_NOTE_BY_ID, { id });
      const note = data?.note;
      if (!note) continue;
      if (isSealed(note)) {
        // The flags changed since the rows were read: it must not stay here.
        await copy.remove(noteKey(id));
        delete kept[id];
        continue;
      }
      const record = noteRecord(note);
      await copy.put(noteKey(id), record);
      if (isSketch(row)) sketchChars += record.content.length - (have?.chars || 0);
      kept[id] = { updatedAt: record.updatedAt, chars: record.content.length };
      out.fetched += 1;
    }
    out.ok = true;
  } catch {
    // The server stopped answering. What was fetched is recorded below.
  }
  await copy.put(LIBRARY_KEY, library);
  out.library = library;
  return out;
}

/**
 * A save the server has just accepted: put it in the device copy directly,
 * so a 3 MB sketch is not downloaded again to learn what this device sent.
 * Only for a note whose body is already kept here; a new note is picked up
 * by the next `syncLibrary`.
 */
export async function rememberSaved(copy, { id, title, content, tags, updatedAt }) {
  if (!copy || !id) return false;
  const [kept, lib] = await Promise.all([copy.get(noteKey(id)), copy.get(LIBRARY_KEY)]);
  const library = lib?.value;
  if (!kept?.value || !library?.kept?.[id]) return false;
  const record = noteRecord({
    ...kept.value,
    ...(typeof title === 'string' ? { title } : {}),
    ...(typeof content === 'string' ? { content } : {}),
    ...(Array.isArray(tags) ? { tags } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  });
  await copy.put(noteKey(id), record);
  library.kept[id] = { updatedAt: record.updatedAt, chars: record.content.length };
  library.rows = library.rows.map((row) => (row.id === id
    ? { ...row, title: record.title, tags: record.tags, updatedAt: record.updatedAt }
    : row));
  await copy.put(LIBRARY_KEY, library);
  return true;
}

/** Note that a note was opened here (the sketch rule counts it). */
export async function rememberOpened(copy, id, now = Date.now()) {
  if (!copy || !id) return;
  const opened = (await copy.get(OPENED_KEY))?.value || {};
  // Once a day is enough for a 90-day rule.
  if (now - (Number(opened[id]) || 0) < DAY_MS) return;
  opened[id] = now;
  await copy.put(OPENED_KEY, opened);
}
