import { useRef, useState } from 'react';
import { useMutation } from '@apollo/client';
import { CREATE_TODO_TASK, RECORD_SKETCH_TASKS_SENT } from '../../graphql/mutations';
import { taskInputFor } from '../../utils/journalLines';
import { circledReading, circleSentKeys, newCircleClientId } from '../../utils/circleTask';
import { personOfNote, personTag } from '../../utils/oneOnOne';

/** The gateway allows the model 45 s; wait a little longer than that, never forever. */
export const CIRCLE_READ_TIMEOUT_MS = 50000;

export const CIRCLE_NOTHING_READ = 'No writing was found in what you circled. Circle the words and try again.';
export const CIRCLE_CREATE_FAILED = 'The task wasn’t added to TodoGeek. Check the connection and try again.';

/**
 * The "Circle to make a task" slice of the note editor: the circled ink is
 * read, shown for correction, and only "Add to TodoGeek" creates anything.
 * Cancel, Back, Escape, a failed reading: no task. The sketch is never changed.
 *
 * The crop is read WITHOUT a `noteId`: with one, the gateway would keep the
 * crop's reading as the whole page's transcript. It counts against the same
 * daily limit as Convert and Send tasks.
 *
 * The task is built the way "Send tasks" builds one (journalLines
 * `taskInputFor`): TodoGeek's own grammar, no date written means today, a
 * line saying which note it came from, and a 1:1's person tag.
 *
 * `circle`: null, or `{ crop, phase: 'reading' | 'ready' | 'failed', text,
 * message, creating, createError }`.
 */
export function useCircleTask({
  title, savedNoteIdRef, tagsRef, oneOnOneTagRef, sketchApiRef, settleSave,
  transcribeSketchMutation, transcribeErrorMessage, setTranscriptView, notify,
}) {
  const [createTodoTask] = useMutation(CREATE_TODO_TASK);
  const [recordTasksSent] = useMutation(RECORD_SKETCH_TASKS_SENT);
  const [circle, setCircle] = useState(null);
  const runRef = useRef(0);
  // One idempotency key per circled crop, kept across a failed attempt.
  const clientIdRef = useRef('');
  const readingRef = useRef(null);

  const read = async (crop) => {
    const run = ++runRef.current;
    const stale = () => run !== runRef.current;
    readingRef.current = null;
    setCircle((c) => (c ? { ...c, phase: 'reading', message: '', createError: '' } : c));
    try {
      const { data } = await transcribeSketchMutation({
        variables: { image: crop.image.base64, mediaType: crop.image.mediaType, source: 'sketch' },
        context: { timeoutMs: CIRCLE_READ_TIMEOUT_MS },
      });
      if (stale()) return;
      const reading = circledReading(data?.transcribeSketch?.text);
      if (!reading.text) {
        setCircle((c) => (c ? { ...c, phase: 'failed', message: CIRCLE_NOTHING_READ } : c));
        return;
      }
      readingRef.current = reading;
      setCircle((c) => (c ? { ...c, phase: 'ready', text: reading.text } : c));
    } catch (err) {
      if (stale()) return;
      const message = err?.graphQLErrors?.length || err?.networkError
        ? transcribeErrorMessage(err)
        : 'Couldn’t read that handwriting. Try again.';
      setCircle((c) => (c ? { ...c, phase: 'failed', message } : c));
    }
  };

  /** The editor's `onLasso`: a new crop is a new task. */
  const openCircleTask = (crop) => {
    if (!crop?.image?.base64) return;
    clientIdRef.current = newCircleClientId();
    setCircle({ crop, phase: 'reading', text: '', message: '', creating: false, createError: '' });
    read(crop);
  };

  const closeCircleTask = () => {
    if (circle?.creating) return;
    runRef.current += 1;
    setCircle(null);
    sketchApiRef.current?.clearLasso?.();
  };

  const retryCircleTask = () => {
    if (circle?.crop) read(circle.crop);
  };

  const setCircleText = (text) => setCircle((c) => (c ? { ...c, text, createError: '' } : c));

  /** The editor's `onLassoError`: the circled writing never became a picture. */
  const handleLassoError = (message) => notify(message, { tone: 'warning' });

  const createCircleTask = async () => {
    const current = circle;
    if (!current || current.phase !== 'ready' || current.creating) return;
    const text = current.text;
    setCircle((c) => (c ? { ...c, creating: true, createError: '' } : c));
    let sketchId = null;
    try {
      // The task says which note it came from: a new note is saved first.
      if (!savedNoteIdRef.current) await settleSave();
      sketchId = savedNoteIdRef.current || null;
      const person = personOfNote(tagsRef.current, oneOnOneTagRef.current);
      const now = new Date();
      const input = taskInputFor({ kind: 'task', text }, {
        now, today: now, sketch: sketchId ? { id: sketchId, title } : null, origin: window.location.origin,
        tags: person ? [personTag(oneOnOneTagRef.current, person)] : [],
      });
      if (!input) throw new Error('no words');
      await createTodoTask({ variables: { ...input, clientId: clientIdRef.current } });
    } catch {
      // The same clientId on the next press: a task that did land is not made twice.
      setCircle((c) => (c ? { ...c, creating: false, createError: CIRCLE_CREATE_FAILED } : c));
      return;
    }
    if (sketchId) {
      try {
        const { data } = await recordTasksSent({ variables: { noteId: sketchId, keys: circleSentKeys(readingRef.current, text) } });
        if (data?.recordSketchTasksSent) setTranscriptView(data.recordSketchTasksSent);
      } catch {
        // The task is in TodoGeek; only the "already sent" memory was lost.
      }
    }
    runRef.current += 1;
    setCircle(null);
    sketchApiRef.current?.clearLasso?.();
    notify('Added to TodoGeek.', { tone: 'success' });
  };

  return {
    circle, openCircleTask, closeCircleTask, retryCircleTask, setCircleText,
    createCircleTask, handleLassoError,
  };
}
