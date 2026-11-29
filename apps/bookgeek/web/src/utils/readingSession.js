/**
 * Reading in the app keeps the reader's shelf and progress in step
 * (overnight pass 2026-11-29; FRICTION_REVIEW_2026-11 BookGeek #2: "reading
 * never updates progress or shelf").
 *
 * The rules, all for the person reading (shelf and progress are per reader):
 *
 *   - **Opening a book you have not started** moves it to Reading, and fills
 *     in the day you started if it had none. "Not started" is Unread (or no
 *     shelf), Want to read and Need to find. A book that is finished, on
 *     Read, Gave up, On Reader (that list mirrors the e-reader, kept by hand)
 *     or one of your own shelves is left where you put it.
 *   - **Closing the reader saves how far in you are**, as a percentage, but
 *     only after a page was actually turned, and only FORWARD: opening the
 *     browser reader at last month's place never lowers a number you set by
 *     hand while reading on the Kindle. Lowering it is the slider's job.
 *   - **Reaching the end** offers "Mark as read"; it never moves the book to
 *     Read by itself (the last page may be the appendix).
 *   - Every one of these is announced on close with Undo
 *     (views/detail/readingSessionToast.jsx).
 *
 * This is NOT position sync (S-D3 stands): where you are in the book stays on
 * the device (utils/readerPosition.js); only the percentage is saved.
 */
import { todayAsCalendarIso } from "./lastRead";

/** Shelves a book leaves for Reading when you open it in the reader. */
export const START_READING_FROM = new Set(["", "unread", "want-to-read", "need-to-find"]);

/** The reader's percentage at which you have reached the end. */
export const FINISHED_AT = 99;

const progressOf = (book) =>
  Number.isFinite(book?.readingProgress) ? Math.round(book.readingProgress) : null;

/**
 * The extra fields a move to Reading sends, or null when opening this book
 * should not move it. `{}` means "move, nothing else"; `{ dateStarted }` when
 * it had no start date.
 */
export function startReadingExtra(book, now = new Date()) {
  if (!book) return null;
  const shelf = book.shelf || "";
  if (!START_READING_FROM.has(shelf)) return null;
  // No shelf / Unread but with a last-read date is a finished book (the
  // gateway's unread rule agrees): opening it again is not "starting" it.
  if ((shelf === "" || shelf === "unread") && book.dateFinished) return null;
  return book.dateStarted ? {} : { dateStarted: todayAsCalendarIso(now) };
}

/**
 * The percentage to save when a reading session ends, or null.
 * `first` is the first percentage the reader knew this session, `latest`
 * the last; `saved` is the book's progress before the session.
 */
export function progressToSave({ first, latest, saved }) {
  if (!Number.isFinite(latest) || !Number.isFinite(first)) return null;
  if (latest === first) return null; // no page turned
  const value = Math.min(100, Math.max(0, Math.round(latest)));
  if (Number.isFinite(saved) && value <= saved) return null; // forward only
  return value;
}

/**
 * Whether the detail sheet shows the progress slider: on the shelves where a
 * book is being read (Reading, On Reader), or whenever it is part-way. An
 * unread book with no progress has nothing to slide.
 */
export function showsProgress(book) {
  if (!book) return false;
  if (book.shelf === "reading" || book.shelf === "on-reader") return true;
  const p = progressOf(book);
  return p !== null && p > 0 && p < 100;
}

export { progressOf };
