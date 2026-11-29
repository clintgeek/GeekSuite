/**
 * Everything the `/book/:id` sheet needs: the book (from the cache when the
 * library already holds its row, from the gateway on a deep link), and every
 * action the sheet offers — read, send to Kindle, shelf, progress, download
 * formats, attach a file, enrich, covers, edit + AI draft, delete.
 *
 * Returned under the prop names `BookDetailModal` has always taken, so the
 * view did not change. The route mounts one of these per book id
 * (views/BookDetailRoute.jsx keys it), so per-book state — "Sending to…",
 * a picked-but-unsent file, an open confirm — cannot leak from one book to
 * the next: that whole class of bug (CONTEXT.md, going-over P1 "per-book state
 * leaked between books") is gone by construction rather than by a reset list.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@apollo/client";
import { useLocation } from "react-router-dom";
import { useToast } from "@geeksuite/ui";
import { GET_BOOK } from "../graphql/queries.js";
import { apiUrl, authFetch } from "../utils/authFetch";
import { isAsIsFormat } from "../utils/comic";
import { calendarDayToIso, isoToCalendarDay, todayAsCalendarIso } from "../utils/lastRead";
import { notifyMovedToRead } from "../views/detail/movedToReadToast";
import { notifyMovedToTrash } from "../views/detail/movedToTrashToast";
import { notifyFinishedProgress, notifyReadingSession } from "../views/detail/readingSessionToast";
import { FINISHED_AT, progressOf, progressToSave, startReadingExtra } from "../utils/readingSession";
import { bookIdOf, restoreBookRecord, useBookActions } from "./useBookActions";
import { useBookEdit } from "./useBookEdit";
import { useCoverTools } from "./useCoverTools";
import { useReader } from "./useReader";

function clampProgress(value) {
  if (value === "" || value == null) return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, n));
}

export function useBookDetail({ bookId, onClose, onDeleted, readerId = null }) {
  const { data, loading, error } = useQuery(GET_BOOK, {
    variables: { id: bookId },
    // A card tap is answered from the row (Query.book's read policy); a deep
    // link, or a row missing fields, fetches once. After that the sheet only
    // ever reads the cache, so a delete's eviction closes it quietly instead
    // of asking the gateway for a book that no longer exists.
    fetchPolicy: "cache-first",
    nextFetchPolicy: "cache-only",
  });
  const selectedBook = data?.book ?? null;
  const actions = useBookActions();
  const location = useLocation();

  const [downloadOpen, setDownloadOpen] = useState(false);
  const [convertingFormat, setConvertingFormat] = useState(null);
  const [downloadError, setDownloadError] = useState(null);

  const [enrichLoading, setEnrichLoading] = useState(false);
  const [enrichError, setEnrichError] = useState(null);
  const [enrichSummary, setEnrichSummary] = useState(null);

  const [sendToKindleLoading, setSendToKindleLoading] = useState(false);
  const [sendToKindleStatus, setSendToKindleStatus] = useState(null);
  const [sendToKindleError, setSendToKindleError] = useState(null);

  const [uploadFile, setUploadFile] = useState(null);
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [uploadMessage, setUploadMessage] = useState(null);

  const [shelfSavingId, setShelfSavingId] = useState(null);
  const [shelfError, setShelfError] = useState(null);
  const [progressSavingId, setProgressSavingId] = useState(null);
  const [progressDraft, setProgressDraft] = useState("");
  const [progressError, setProgressError] = useState(null);
  const progressCommitRef = useRef(null);

  const [lastReadEditing, setLastReadEditing] = useState(false);
  const [lastReadSaving, setLastReadSaving] = useState(false);
  const [lastReadError, setLastReadError] = useState(null);
  const { notify } = useToast();

  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteIncludeFiles, setDeleteIncludeFiles] = useState(false);

  const covers = useCoverTools({ selectedBook, writeBook: actions.writeBook });
  const edit = useBookEdit({ selectedBook, updateBook: actions.updateBook });
  const reader = useReader(selectedBook, { readerId });

  // Reset per-book enrichment status whenever the open book changes (an
  // enrich's own write included — its toast has already fired by then).
  useEffect(() => {
    setEnrichError(null);
    setEnrichSummary(null);
    setEnrichLoading(false);
  }, [selectedBook]);

  // Keep the progress field in step with the open book — keyed on the book
  // and its progress, NOT the whole object: every cache write to this book
  // (a star tap, an enrich) hands back a new object, and resetting on those
  // threw away a number the reader had just typed.
  const bookKey = bookIdOf(selectedBook);
  const savedProgress = selectedBook?.readingProgress;
  useEffect(() => {
    // A save still waiting for its debounce owns the field: it is about to
    // write that number, so the old one must not come back meanwhile.
    if (progressCommitRef.current) return;
    setProgressDraft(Number.isFinite(savedProgress) ? Math.round(savedProgress) : "");
    setProgressError(null);
  }, [bookKey, savedProgress]);

  // Closing the sheet (or anything else that unmounts it) FLUSHES a pending
  // progress save instead of cancelling it (SUITE_REVIEW_2026-11 BookGeek #2):
  // type 42 and press Back inside the 400 ms debounce, and 42 is still saved.
  const flushProgressRef = useRef(null);
  flushProgressRef.current = flushProgressCommit;
  useEffect(() => () => flushProgressRef.current?.(), []);

  // ---- Reading in the app (utils/readingSession.js) ------------------------
  // One session per opening of the reader: what the book was before (for
  // Undo), whether opening it moved it to Reading, and the first and latest
  // percentage the reader reported.
  const bookRef = useRef(selectedBook);
  bookRef.current = selectedBook;
  const sessionRef = useRef(null);
  const readerOpen = reader.readerOpen;

  useEffect(() => {
    const book = bookRef.current;
    if (readerOpen && book && !sessionRef.current) {
      sessionRef.current = {
        before: {
          shelf: book.shelf || "",
          dateStarted: book.dateStarted || null,
          readingProgress: progressOf(book),
        },
        moved: false,
        setStarted: false,
        first: null,
        latest: null,
        saved: null,
      };
    } else if (!readerOpen && sessionRef.current) {
      endReadingSessionRef.current?.();
    }
  }, [readerOpen]);

  /** The reader put its first page up: a book you had not started moves to Reading. */
  function handleReaderRendered() {
    const session = sessionRef.current;
    const book = bookRef.current;
    if (!session || session.moved || !book) return;
    const extra = startReadingExtra(book);
    if (!extra) return;
    session.moved = true;
    session.setStarted = "dateStarted" in extra;
    actions.updateShelf(book, "reading", extra).catch((err) => {
      session.moved = false;
      notify(err?.message || "Couldn't move it to Reading.", { tone: "error" });
    });
  }

  /** Every percentage the reader works out (null until it knows). */
  function handleReaderProgress(pct) {
    const session = sessionRef.current;
    if (!session || !Number.isFinite(pct)) return;
    if (session.first === null) session.first = pct;
    session.latest = pct;
  }

  /** Save the session's percentage now, if it earns a save. Resolves to it, or null. */
  async function saveSessionProgress(session) {
    const value = progressToSave({
      first: session.first,
      latest: session.latest,
      saved: session.before.readingProgress,
    });
    if (value === null || value === session.saved) return session.saved;
    const id = bookIdOf(bookRef.current);
    if (!id) return null;
    session.saved = value;
    try {
      await actions.updateBook(id, { readingProgress: value }, "Couldn't save how far you read");
      return value;
    } catch (err) {
      session.saved = null;
      notify(err?.message || "Couldn't save how far you read", { tone: "error" });
      return null;
    }
  }

  // The app sent to the background mid-book (a phone locking, a PWA swiped
  // away) saves too; the toast waits for the reader to close.
  useEffect(() => {
    if (!readerOpen || typeof document === "undefined") return undefined;
    const onHide = () => {
      if (document.visibilityState === "hidden" && sessionRef.current) {
        saveSessionProgress(sessionRef.current);
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readerOpen]);

  async function endReadingSession() {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (!session) return;
    const saved = await saveSessionProgress(session);
    const book = bookRef.current;
    const finished = Number.isFinite(session.latest) && session.latest >= FINISHED_AT && book?.shelf !== "read";
    notifyReadingSession(
      notify,
      { moved: session.moved, saved, finished },
      {
        undo: () => {
          const current = bookRef.current || book;
          const input = {};
          if (Number.isFinite(saved)) input.readingProgress = session.before.readingProgress;
          if (session.setStarted) input.dateStarted = session.before.dateStarted;
          const undone = session.moved
            ? actions.updateShelf(current, session.before.shelf, input)
            : actions.updateBook(bookIdOf(current), input, "Couldn't undo that.");
          undone.catch((err) => notify(err?.message || "Couldn't undo that.", { tone: "error" }));
        },
        markRead: () => {
          const current = bookRef.current || book;
          const before = { shelf: current.shelf || "", dateFinished: current.dateFinished || null };
          actions
            .updateShelf(current, "read")
            .then((updated) => announceMovedToRead(updated, before))
            .catch((err) => notify(err?.message || "Couldn't move it to Read.", { tone: "error" }));
        },
      }
    );
  }
  const endReadingSessionRef = useRef(null);
  endReadingSessionRef.current = endReadingSession;
  // The sheet going away with the reader still open (Back twice) ends it too.
  useEffect(() => () => endReadingSessionRef.current?.(), []);

  function handleUploadFileChange(event) {
    const file = event.target.files && event.target.files[0];
    setUploadFile(file || null);
    setUploadError(null);
    setUploadMessage(null);
  }

  async function handleUploadBookFile(book) {
    const id = bookIdOf(book);
    if (!id) return;
    if (!uploadFile) {
      setUploadError("Choose a file to attach first.");
      return;
    }

    setUploadLoading(true);
    setUploadError(null);
    setUploadMessage(null);

    try {
      const formData = new FormData();
      formData.append("file", uploadFile);

      const res = await authFetch(`/books/${ id }/upload`, { method: "POST", body: formData });

      const json = await res.json().catch(() => null);
      if (!res.ok || json?.success === false) {
        const message = json?.error?.message || json?.message || "Failed to attach file";
        throw new Error(message);
      }

      actions.writeBook(json.data || null);
      setUploadMessage("File attached to this book.");
      setUploadFile(null);
    } catch (err) {
      setUploadError(err.message || "Failed to attach file");
    } finally {
      setUploadLoading(false);
    }
  }

  /**
   * `direct`: the file is already there and wanted as it is (a comic's
   * Download button), so it goes to the browser's downloader too.
   */
  async function handleDownload(book, format, { direct = false } = {}) {
    const id = bookIdOf(book);
    if (!id) return;

    // A comic archive or a PDF is handed to the browser's own downloader.
    // The fetch-then-blob below holds the whole file in memory first, which
    // is fine for a 2 MB ebook and not for a 300 MB manga volume on a phone.
    if (direct || isAsIsFormat(format)) {
      setDownloadOpen(false);
      setDownloadError(null);
      const a = document.createElement("a");
      a.href = apiUrl(`/books/${ id }/download/${ format }`);
      a.download = "";
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    setConvertingFormat(format);
    setDownloadOpen(false);
    setDownloadError(null);

    try {
      const res = await authFetch(`/books/${ id }/download/${ format }`);

      if (!res.ok) {
        const text = await res.text().catch(() => "Download failed");
        let message = "Download failed";
        try {
          const json = JSON.parse(text);
          message = json.error || json.message || message;
        } catch {
          message = text || message;
        }
        throw new Error(message);
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeTitle = (book.title || "book").replace(/[^a-zA-Z0-9 _.-]/g, "_");
      a.href = blobUrl;
      a.download = `${ safeTitle }.${ format }`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (err) {
      setDownloadError(err.message || "Download failed");
    } finally {
      setConvertingFormat(null);
    }
  }

  async function handleEnrichSelectedBook() {
    const id = bookIdOf(selectedBook);
    if (!id) return;

    setEnrichLoading(true);
    setEnrichError(null);
    setEnrichSummary(null);

    try {
      const res = await authFetch(`/books/${ id }/enrich`, { method: "POST" });

      const json = await res.json().catch(() => null);
      if (!res.ok || json?.success === false) {
        const message = json?.error?.message || json?.message || "Metadata enrichment failed";
        throw new Error(message);
      }

      const result = json.data || {};
      const updatedFields = Array.isArray(result.updatedFields) ? result.updatedFields : [];

      actions.writeBook(result.book || null);

      if (updatedFields.length > 0) {
        setEnrichSummary(`Updated: ${ updatedFields.join(", ") }`);
      } else {
        setEnrichSummary("No changes were needed; metadata already populated.");
      }
    } catch (err) {
      setEnrichError(err.message || "Metadata enrichment failed");
    } finally {
      setEnrichLoading(false);
    }
  }

  // An email cannot be unsent: one send at a time, whatever the taps do (a
  // double tap on the confirm's Send landed twice while the dialog faded).
  const kindleInFlightRef = useRef(false);

  async function handleSendToKindle(book) {
    const id = bookIdOf(book);
    if (!id || kindleInFlightRef.current) return;
    kindleInFlightRef.current = true;

    setSendToKindleLoading(true);
    setSendToKindleError(null);
    setSendToKindleStatus(null);

    try {
      const res = await authFetch(`/books/${ id }/send-to-kindle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.success === false) {
        const message = json?.error?.message || json?.message || "Send to Kindle failed";
        throw new Error(message);
      }

      setSendToKindleStatus(json.data || null);
    } catch (err) {
      setSendToKindleError(err.message || "Send to Kindle failed");
    } finally {
      kindleInFlightRef.current = false;
      setSendToKindleLoading(false);
    }
  }

  async function handleUpdateProgress(book, value) {
    const id = bookIdOf(book);
    if (!id) return;
    const next = clampProgress(value);
    if (next === null) return;
    const current = Number.isFinite(book.readingProgress) ? Math.round(book.readingProgress) : null;
    if (next === current) return;

    if (progressCommitRef.current) {
      clearTimeout(progressCommitRef.current.timer);
      progressCommitRef.current = null;
    }
    setProgressSavingId(id);
    setProgressError(null);
    try {
      const updated = await actions.updateBook(id, { readingProgress: next }, "Failed to update progress");
      // 100% on a book that is not on Read asks, once, whether it is finished.
      if (next >= 100 && (updated?.shelf ?? book.shelf) !== "read") {
        notifyFinishedProgress(notify, {
          moveToRead: () => {
            const current = bookRef.current || updated || book;
            const before = { shelf: current.shelf || "", dateFinished: current.dateFinished || null };
            actions
              .updateShelf(current, "read")
              .then((moved) => announceMovedToRead(moved, before))
              .catch((err) => notify(err?.message || "Couldn't move it to Read.", { tone: "error" }));
          },
        });
      }
    } catch (err) {
      console.error("Failed to update progress", err);
      setProgressError(err?.message || "Failed to save progress");
      setProgressDraft(current ?? "");
    } finally {
      setProgressSavingId(null);
    }
  }

  // Save shortly after the last change so dragging the slider or typing a
  // number both land without depending on a release/blur event. The pending
  // save is kept as data (book + value), not only as a timer, so it can be
  // run early by `flushProgressCommit`.
  function scheduleProgressCommit(book, value) {
    if (progressCommitRef.current) clearTimeout(progressCommitRef.current.timer);
    const timer = setTimeout(() => {
      progressCommitRef.current = null;
      handleUpdateProgress(book, value);
    }, 400);
    progressCommitRef.current = { timer, book, value };
  }

  /** Run a waiting progress save now. No-op when nothing is waiting. */
  function flushProgressCommit() {
    const pending = progressCommitRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    progressCommitRef.current = null;
    handleUpdateProgress(pending.book, pending.value);
  }

  async function handleUpdateShelf(book, newShelf) {
    const id = bookIdOf(book);
    if (!id) return;
    // "" clears the shelf (the detail sheet's "No shelf" row); only a true
    // no-op — same value as today — is skipped.
    if (newShelf === undefined || newShelf === null) return;
    if ((newShelf || "") === (book.shelf || "")) return;

    setShelfSavingId(id);
    setShelfError(null);
    const before = { shelf: book.shelf || "", dateFinished: book.dateFinished || null };
    try {
      const updated = await actions.updateShelf(book, newShelf);
      if (newShelf === "read") announceMovedToRead(updated, before);
    } catch (err) {
      // Was `console.error` and nothing else: with the gateway down the sheet
      // closed, the shelf did not move, and the user was told nothing at all.
      console.error("Failed to update shelf", err);
      setShelfError(err?.message || "Failed to update shelf");
    } finally {
      setShelfSavingId(null);
    }
  }

  /**
   * The Moved-to-Read toast (views/detail/movedToReadToast.jsx). Undo puts the
   * shelf back and, when the move filled in today, the date too — back to
   * empty. The toast outlives the sheet, so its handlers report through the
   * toast, never through this sheet's state (Change date aside: it opens the
   * editor on this sheet, which is still up when it is tapped).
   */
  function announceMovedToRead(updated, before) {
    notifyMovedToRead(notify, before, {
      undo: () => {
        const extra = before.dateFinished ? undefined : { dateFinished: null };
        actions
          .updateShelf(updated, before.shelf, extra)
          .catch((err) => notify(err?.message || "Couldn't undo that.", { tone: "error" }));
      },
      changeDate: () => {
        setLastReadError(null);
        setLastReadEditing(true);
      },
      setToday: () => {
        actions
          .setLastRead(updated, todayAsCalendarIso())
          .then(() => notify("Last read set to today", { tone: "success" }))
          .catch((err) => notify(err?.message || "Couldn't save the last-read date", { tone: "error" }));
      },
    });
  }

  /**
   * Save the detail page's "Last read": `day` is the date input's
   * `YYYY-MM-DD`, or "" to clear. Stored as UTC midnight of that day; an
   * unchanged day writes nothing (so an idle Save never rounds off a real
   * instant).
   */
  async function handleSaveLastRead(book, day) {
    if (!bookIdOf(book)) return;
    if ((day || "") === isoToCalendarDay(book.dateFinished)) {
      setLastReadEditing(false);
      return;
    }
    const iso = calendarDayToIso(day);
    if (day && !iso) {
      setLastReadError("Pick a date, or Clear.");
      return;
    }
    setLastReadSaving(true);
    setLastReadError(null);
    try {
      await actions.setLastRead(book, iso);
      setLastReadEditing(false);
    } catch (err) {
      setLastReadError(err?.message || "Couldn't save the last-read date");
    } finally {
      setLastReadSaving(false);
    }
  }

  async function handleDeleteSelectedBook() {
    const id = bookIdOf(selectedBook);
    if (!id) return;

    setDeleteLoading(true);
    setDeleteError(null);

    const title = selectedBook?.title;
    const search = location.search || "";
    try {
      // The sheet closes BEFORE the book leaves the cache, so it never renders
      // a book that is gone.
      await actions.deleteBook(id, {
        deleteFiles: deleteIncludeFiles,
        beforeEvict: (deletedId) => {
          setDeleteConfirmOpen(false);
          onDeleted?.(deletedId);
        },
      });
      // It is in Recently deleted, so a mis-tap is one tap to undo. The toast
      // outlives the sheet: its handler reports through the toast only.
      notifyMovedToTrash(notify, title, () => {
        restoreBookRecord(actions.client, id, { search })
          .then(() => notify(`Restored “${ title || "Untitled" }”`, { tone: "success" }))
          .catch((err) => notify(err?.message || "Couldn't restore it — try Settings → Recently deleted.", { tone: "error" }));
      });
    } catch (err) {
      setDeleteError(err.message || "Delete failed.");
    } finally {
      setDeleteLoading(false);
    }
  }

  return {
    // The book and how it loaded — the route decides what a miss means.
    selectedBook,
    bookLoading: loading && !selectedBook,
    bookError: error || null,
    closeBookModal: onClose,

    downloadOpen,
    setDownloadOpen,
    convertingFormat,
    downloadError,
    handleDownload,

    enrichLoading,
    enrichError,
    enrichSummary,
    handleEnrichSelectedBook,

    sendToKindleLoading,
    sendToKindleStatus,
    sendToKindleError,
    handleSendToKindle,

    uploadFile,
    uploadLoading,
    uploadError,
    uploadMessage,
    handleUploadFileChange,
    handleUploadBookFile,

    shelfSavingId,
    shelfError,
    handleUpdateShelf,

    lastReadEditing,
    setLastReadEditing,
    lastReadSaving,
    lastReadError,
    handleSaveLastRead,

    progressDraft,
    setProgressDraft,
    progressError,
    progressSavingId,
    scheduleProgressCommit,
    flushProgressCommit,
    handleUpdateProgress,

    deleteLoading,
    deleteError,
    setDeleteError,
    deleteConfirmOpen,
    setDeleteConfirmOpen,
    deleteIncludeFiles,
    setDeleteIncludeFiles,
    handleDeleteSelectedBook,

    ...covers,
    ...edit,
    reader,
    handleReaderRendered,
    handleReaderProgress,
    setReaderOpen: reader.setReaderOpen,
    setReaderError: reader.setReaderError,
  };
}
