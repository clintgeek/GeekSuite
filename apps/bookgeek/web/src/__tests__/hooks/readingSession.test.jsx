/**
 * Reading in the app keeps the shelf and progress in step (overnight
 * 2026-11-29; utils/readingSession.js): opening an unstarted book moves it
 * to Reading, closing the reader saves how far in you are (forward only,
 * after a page turn), reaching the end offers Mark as read, all with Undo.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ApolloProvider } from "@apollo/client";
import { MemoryRouter } from "react-router-dom";
import { GeekToastContext } from "@geeksuite/ui";
import { createTestClient, libraryServer, makeBook, stubFetch } from "../appHarness";
import { GET_BOOK } from "../../graphql/queries.js";
import { useBookDetail } from "../../hooks/useBookDetail";
import { progressToSave, showsProgress, startReadingExtra } from "../../utils/readingSession";
import { readingSessionMessage } from "../../views/detail/readingSessionToast";

beforeEach(() => { stubFetch(); });
afterEach(() => { vi.unstubAllGlobals(); });

function mount(over = {}) {
  const book = makeBook(1, over);
  const { db, handlers } = libraryServer([book]);
  const { client, calls } = createTestClient(handlers);
  client.writeQuery({ query: GET_BOOK, variables: { id: book.id }, data: { book } });
  const notify = vi.fn(() => 1);
  const wrapper = ({ children }) => (
    <ApolloProvider client={client}>
      <GeekToastContext.Provider value={{ notify, dismiss: () => {} }}>
        <MemoryRouter>{children}</MemoryRouter>
      </GeekToastContext.Provider>
    </ApolloProvider>
  );
  const hook = renderHook(() => useBookDetail({ bookId: book.id, onClose: () => {}, onDeleted: () => {} }), { wrapper });
  const writes = () => calls.filter((c) => c.name === "UpdateBook").map((c) => c.variables.input);
  return { ...hook, db, book, notify, writes };
}

/** The labelled buttons inside a toast's `action` element. */
function toastActions(call) {
  const actions = call?.[1]?.action?.props?.actions ?? [];
  return Object.fromEntries(actions);
}

async function openReader(result) {
  await waitFor(() => expect(result.current.selectedBook).toBeTruthy());
  act(() => result.current.reader.setReaderOpen(true));
}

describe("opening a book in the reader", () => {
  it("moves an unread book to Reading and fills in the start date", async () => {
    const { result, writes } = mount({ shelf: "unread", readingProgress: null });
    await openReader(result);
    act(() => result.current.handleReaderRendered());
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({ shelf: "reading" });
    expect(writes()[0].dateStarted).toMatch(/T00:00:00\.000Z$/);
  });

  it("leaves a book on Read, Gave up, On Reader or a custom shelf where it is", async () => {
    for (const shelf of ["read", "abandoned", "on-reader", "custom-beach"]) {
      const { result, writes, unmount } = mount({ shelf });
      await openReader(result);
      act(() => result.current.handleReaderRendered());
      await new Promise((r) => setTimeout(r, 10));
      expect(writes()).toEqual([]);
      unmount();
    }
  });

  it("closing says so, with Undo that puts the shelf, start date and progress back", async () => {
    const { result, writes, notify, db } = mount({ shelf: "want-to-read", readingProgress: null, dateStarted: null });
    await openReader(result);
    act(() => result.current.handleReaderRendered());
    act(() => {
      result.current.handleReaderProgress(10);
      result.current.handleReaderProgress(25);
    });
    act(() => result.current.reader.setReaderOpen(false));

    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(notify.mock.calls[0][0]).toBe("Moved to Reading · 25% read");
    expect(writes().some((w) => w.readingProgress === 25)).toBe(true);

    act(() => toastActions(notify.mock.calls[0]).Undo());
    await waitFor(() => expect(db.books[0].shelf).toBe("want-to-read"));
    expect(writes().at(-1)).toEqual({ shelf: "want-to-read", readingProgress: null, dateStarted: null });
  });
});

describe("closing the reader", () => {
  it("never lowers progress set by hand, and says nothing when nothing changed", async () => {
    const { result, writes, notify } = mount({ shelf: "reading", readingProgress: 60 });
    await openReader(result);
    act(() => result.current.handleReaderRendered());
    act(() => {
      result.current.handleReaderProgress(10);
      result.current.handleReaderProgress(12);
    });
    act(() => result.current.reader.setReaderOpen(false));
    await new Promise((r) => setTimeout(r, 20));
    expect(writes()).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("saves nothing when no page was turned", async () => {
    const { result, writes } = mount({ shelf: "reading", readingProgress: 5 });
    await openReader(result);
    act(() => result.current.handleReaderProgress(40));
    act(() => result.current.reader.setReaderOpen(false));
    await new Promise((r) => setTimeout(r, 20));
    expect(writes()).toEqual([]);
  });

  it("at the end offers Mark as read, which moves it to Read with today's date", async () => {
    const { result, writes, notify, db } = mount({ shelf: "reading", readingProgress: 80, dateFinished: null });
    await openReader(result);
    act(() => {
      result.current.handleReaderProgress(95);
      result.current.handleReaderProgress(100);
    });
    act(() => result.current.reader.setReaderOpen(false));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(notify.mock.calls[0][0]).toBe("You reached the end · 100% read");
    const { "Mark as read": markRead } = toastActions(notify.mock.calls[0]);
    expect(markRead).toBeTypeOf("function");
    act(() => markRead());
    await waitFor(() => expect(db.books[0].shelf).toBe("read"));
    expect(writes().at(-1)).toMatchObject({ shelf: "read" });
    expect(writes().at(-1).dateFinished).toMatch(/T00:00:00\.000Z$/);
  });
});

describe("the slider at 100%", () => {
  it("asks whether the book is finished, with Move to Read", async () => {
    const { result, notify, db } = mount({ shelf: "reading", readingProgress: 90 });
    await waitFor(() => expect(result.current.selectedBook).toBeTruthy());
    await act(() => result.current.handleUpdateProgress(result.current.selectedBook, 100));
    expect(notify.mock.calls[0][0]).toBe("100% read · Finished it?");
    act(() => toastActions(notify.mock.calls[0])["Move to Read"]());
    await waitFor(() => expect(db.books[0].shelf).toBe("read"));
  });

  it("does not ask for a book already on Read", async () => {
    const { result, notify } = mount({ shelf: "read", readingProgress: 90 });
    await waitFor(() => expect(result.current.selectedBook).toBeTruthy());
    await act(() => result.current.handleUpdateProgress(result.current.selectedBook, 100));
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("the rules", () => {
  it("startReadingExtra: only unstarted shelves, and a finished unshelved book is not unstarted", () => {
    const now = new Date(2026, 10, 29, 21, 0);
    expect(startReadingExtra({ shelf: "" }, now)).toEqual({ dateStarted: "2026-11-29T00:00:00.000Z" });
    expect(startReadingExtra({ shelf: "need-to-find", dateStarted: "2025-01-01T00:00:00.000Z" }, now)).toEqual({});
    expect(startReadingExtra({ shelf: "", dateFinished: "2024-03-01T00:00:00.000Z" }, now)).toBeNull();
    expect(startReadingExtra({ shelf: "reading" }, now)).toBeNull();
  });

  it("progressToSave: forward only, after a page turn", () => {
    expect(progressToSave({ first: 10, latest: 20, saved: null })).toBe(20);
    expect(progressToSave({ first: 10, latest: 10, saved: null })).toBeNull();
    expect(progressToSave({ first: 10, latest: 20, saved: 20 })).toBeNull();
    expect(progressToSave({ first: null, latest: 20, saved: null })).toBeNull();
  });

  it("showsProgress: the slider is for books being read or part-way", () => {
    expect(showsProgress({ shelf: "unread", readingProgress: 0 })).toBe(false);
    expect(showsProgress({ shelf: "read", readingProgress: 100 })).toBe(false);
    expect(showsProgress({ shelf: "reading", readingProgress: 0 })).toBe(true);
    expect(showsProgress({ shelf: "on-reader" })).toBe(true);
    expect(showsProgress({ shelf: "abandoned", readingProgress: 40 })).toBe(true);
  });

  it("the toast's sentence", () => {
    expect(readingSessionMessage({ moved: true })).toBe("Moved to Reading");
    expect(readingSessionMessage({ saved: 38 })).toBe("38% read");
    expect(readingSessionMessage({})).toBeNull();
  });
});
