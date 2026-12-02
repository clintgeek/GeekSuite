/**
 * circleTask.js — circled handwriting, on its way to being ONE TodoGeek task
 * ("Circle to make a task": components/editors/LassoLayer.jsx).
 *
 * The circled ink is read by the same transcription "Send tasks" uses. What
 * is different is what the reading means: a circle is one thing to do, so
 * however many lines it was written across, it is one task. (Handwriting
 * wraps. "Send tasks" is the way to send several journal lines at once.)
 */
import { lineKey, looseKey, readMark } from './journalLines';

/** Lines the transcriber writes for things that are not words. */
const NOT_WRITING = /^\[(no writing|drawing:[^\]]*)\]$/i;

/**
 * A transcript of circled handwriting → the words of one task.
 *
 * A journal or list mark at the start of a line ("• call Bob", "[ ] milk") is
 * a bullet, not part of the task. The mark's kind is not used either: what is
 * circled becomes an open task whatever was drawn in front of it.
 *
 * @returns {{ text: string, entry: { kind: string, text: string } | null }}
 *   `text` is '' when there was no writing. `entry` is the journal line this
 *   was, when the circle held exactly one marked line (see `circleSentKeys`).
 */
export function circledReading(transcript) {
    const lines = String(transcript ?? '')
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !NOT_WRITING.test(line));
    const marks = lines.map((line) => readMark(line));
    const text = lines
        .map((line, i) => (marks[i] ? marks[i].text : line))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    return { text, entry: lines.length === 1 && marks[0] ? marks[0] : null };
}

/**
 * The keys to remember on the sketch once a circled task has gone, so "Send
 * tasks" does not offer the same line again as new (journalLines `sendTaskRows`).
 * The words as sent, loosely; and when the circle was one journal line, that
 * line exactly as the page reading would key it.
 */
export function circleSentKeys(reading, sentText) {
    const keys = [looseKey(sentText)];
    if (reading?.entry) keys.push(lineKey(reading.entry.kind, reading.entry.text), looseKey(reading.entry.text));
    return [...new Set(keys.filter((k) => k && k !== '~'))];
}

/**
 * A fresh idempotency key for one circled crop, reused on every retry of it:
 * a task that did land is never made twice (TodoGeek keeps one task per
 * `{ createdBy, clientId }`). Random, not derived from the words: the same
 * words circled on purpose a second time are a second task.
 */
export function newCircleClientId() {
    if (globalThis.crypto?.randomUUID) return `ng:circle:${globalThis.crypto.randomUUID()}`;
    return `ng:circle:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
