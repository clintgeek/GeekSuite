/**
 * Keep this week on the device (DOCS/OFFLINE_PLAN.md A4).
 *
 * A day's tasks and ink page are saved when that day is opened. Without this,
 * "tomorrow" would be blank with the server down unless it had been opened
 * before. So after today's page has loaded, the other days of this week are
 * read quietly, one request at a time, and saved the same way.
 *
 * - Tasks for a day are read again when the copy is older than MAX_AGE_MS.
 * - An ink page is megabytes, so it is asked for only when the cheap check
 *   (id and updatedAt, no content) says the device's copy is not the current
 *   one.
 * - The first failure stops the pass: the server is not answering, and the
 *   copies already on the device are what there is.
 *
 * Nothing here is shown or reported; a failure costs nothing but the copy.
 */
import { CHECK_DAY_NOTE, FIND_DAY_NOTE, GET_DAY_TASKS } from '../graphql/documents.js';
import { dayTagFor, tzOffsetFor, weekKeys, weekStart } from '../lib/days.js';
import { readWeekTasks } from '../hooks/useWeekTasks.js';
import { pickDayNote } from '../store/dayNoteStore.js';
import { dayNoteKey, dayTasksKey, weekTasksKey } from './savedCopy.js';

export const MAX_AGE_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 20000;

const read = (client, query, variables) =>
  client.query({ query, variables, fetchPolicy: 'no-cache', context: { timeoutMs: TIMEOUT_MS } });

/**
 * @param {object} opts
 * @param {object} opts.client   Apollo client
 * @param {object} opts.copy     the saved copy (createSavedCopy)
 * @param {string} opts.today    today's key; its week is the one kept
 * @param {string} [opts.skip]   a day already on screen (its hooks keep it)
 * @param {() => boolean} [opts.cancelled]
 * @returns {Promise<{ week: number, tasks: number, notes: number, stopped: boolean }>} what was fetched
 */
export async function prefetchWeek({ client, copy, today, skip = null, cancelled = () => false, now = () => Date.now() }) {
  const done = { week: 0, tasks: 0, notes: 0, stopped: false };
  if (!client || !copy || !today) return done;
  try {
    // The week page keeps its own merged list; keep that too, so the week
    // opens with the server down even if it was never opened while up.
    const monday = weekStart(today);
    const keptWeek = await copy.get(weekTasksKey(monday));
    if (!keptWeek || now() - (keptWeek.value?.readAt ?? 0) > MAX_AGE_MS) {
      const list = await readWeekTasks(client, monday, today);
      if (cancelled()) return done;
      await copy.put(weekTasksKey(monday), { tasks: list, readAt: now() });
      done.week = 1;
    }
    for (const dayKey of weekKeys(today)) {
      if (dayKey === skip) continue;
      if (cancelled()) return done;

      const keptTasks = await copy.get(dayTasksKey(dayKey));
      const age = now() - (keptTasks?.value?.readAt ?? 0);
      if (!keptTasks || age > MAX_AGE_MS) {
        const { data } = await read(client, GET_DAY_TASKS, { date: dayKey, tzOffsetMinutes: tzOffsetFor(dayKey) });
        if (cancelled()) return done;
        if (Array.isArray(data?.dailyTasks)) {
          await copy.put(dayTasksKey(dayKey), { tasks: data.dailyTasks, readAt: now() });
          done.tasks += 1;
        }
      }

      const { data: check } = await read(client, CHECK_DAY_NOTE, { tag: dayTagFor(dayKey) });
      if (cancelled()) return done;
      if (!Array.isArray(check?.notes)) continue;
      const current = pickDayNote(check.notes);
      const keptNote = (await copy.get(dayNoteKey(dayKey)))?.value;
      const same = keptNote
        && (keptNote.noteId || null) === (current?.id || null)
        && (keptNote.updatedAt || null) === (current?.updatedAt || null);
      if (same) continue;
      if (!current) {
        await copy.put(dayNoteKey(dayKey), { noteId: null, content: null, updatedAt: null, readAt: now() });
        done.notes += 1;
        continue;
      }
      const { data: full } = await read(client, FIND_DAY_NOTE, { tag: dayTagFor(dayKey) });
      if (cancelled()) return done;
      if (!Array.isArray(full?.notes)) continue;
      const note = pickDayNote(full.notes);
      await copy.put(dayNoteKey(dayKey), {
        noteId: note?.id || null,
        content: note?.content || null,
        updatedAt: note?.updatedAt || null,
        readAt: now(),
      });
      done.notes += 1;
    }
  } catch {
    done.stopped = true;
  }
  return done;
}
