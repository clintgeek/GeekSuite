/**
 * What closing the reader did, said once, with Undo (utils/readingSession.js).
 *
 *   "Moved to Reading · 12% read"          Undo
 *   "38% read"                             Undo
 *   "You reached the end · 100% read"      Mark as read · Undo
 *
 * And the slider's version of the end: dragging progress to 100% on a book
 * that is not on Read asks "Finished it?" with Move to Read. Nothing here
 * moves a book to Read by itself.
 */
import React from "react";
import { Box, Button } from "@mui/material";

/** Long enough to read and reach on a phone; it asks a question. */
export const READING_SESSION_TOAST_MS = 8000;

const ACTION_SX = { minHeight: 44, textTransform: "none", fontWeight: 600 };

function Actions({ actions }) {
  return (
    <Box sx={{ display: "flex", gap: 0.5 }}>
      {actions.map(([label, onClick]) => (
        <Button key={label} size="small" color="inherit" onClick={onClick} sx={ACTION_SX}>
          {label}
        </Button>
      ))}
    </Box>
  );
}

/** The toast's sentence, or null when the session changed nothing worth saying. */
export function readingSessionMessage({ moved = false, saved = null, finished = false }) {
  const parts = [];
  if (finished) parts.push("You reached the end");
  else if (moved) parts.push("Moved to Reading");
  if (Number.isFinite(saved)) parts.push(`${ saved }% read`);
  else if (finished && moved) parts.push("Moved to Reading");
  return parts.length ? parts.join(" · ") : null;
}

/**
 * @param notify    useToast().notify
 * @param summary   `{ moved, saved, finished }`
 * @param handlers  `{ undo, markRead }`; undo is offered only when something
 *                  was written, Mark as read only when `finished`
 */
export function notifyReadingSession(notify, summary, { undo, markRead }) {
  const message = readingSessionMessage(summary);
  if (!message) return null;
  const changed = summary.moved || Number.isFinite(summary.saved);
  const actions = [
    summary.finished && markRead ? ["Mark as read", markRead] : null,
    changed && undo ? ["Undo", undo] : null,
  ].filter(Boolean);
  return notify(message, {
    tone: "success",
    duration: READING_SESSION_TOAST_MS,
    action: actions.length ? <Actions actions={actions} /> : undefined,
  });
}

/** The slider reached 100% on a book that is not on Read. */
export function notifyFinishedProgress(notify, { moveToRead }) {
  return notify("100% read · Finished it?", {
    tone: "info",
    duration: READING_SESSION_TOAST_MS,
    action: <Actions actions={[["Move to Read", moveToRead]]} />,
  });
}
