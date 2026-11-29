/**
 * ShelfSheet — the shelf picker that replaced the 11px native `<select>`.
 *
 * 44px rows, a shelf-colored dot per row, a check on the current shelf.
 *
 * There is no "No shelf" row any more (overnight 2026-11-29): no shelf and
 * Unread were the same list (the unread rule is "unread or empty, and not
 * finished"), so a book with no shelf shows its check on Unread, and
 * choosing Unread is how a shelf is cleared.
 */
import React from "react";
import {
  Box,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
} from "@mui/material";
import { Check as CheckIcon } from "@mui/icons-material";
import { GeekSheet } from "@geeksuite/ui";
import { useTheme } from "@mui/material/styles";
import { bookId, shelfColor } from "./bookFacts";

export default function ShelfSheet({ open, onClose, book, shelves, shelfSavingId, handleUpdateShelf }) {
  const theme = useTheme();
  const saving = Boolean(shelfSavingId) && shelfSavingId === bookId(book);
  const options = Array.isArray(shelves) ? shelves.filter((s) => s.id !== "all") : [];
  // No shelf reads as Unread unless the book is finished (the unread rule).
  const current = book.shelf || (book.dateFinished ? "" : "unread");

  return (
    <GeekSheet open={open} onClose={onClose} title="Shelf" maxWidth="xs">
      <List disablePadding sx={{ pb: 1 }}>
        {options.map((shelf) => {
          const selected = current === shelf.id;
          return (
            <ListItemButton
              key={shelf.id}
              disabled={saving}
              selected={selected}
              onClick={() => {
                if (!selected) handleUpdateShelf(book, shelf.id);
                onClose();
              }}
              sx={{ minHeight: 44, borderRadius: 1 }}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <Box
                  sx={{
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    bgcolor: shelfColor(theme, shelf.id),
                  }}
                />
              </ListItemIcon>
              <ListItemText
                primary={shelf.label}
                primaryTypographyProps={{ variant: "body2", fontWeight: selected ? 600 : 400 }}
              />
              {selected ? <CheckIcon fontSize="small" sx={{ color: "primary.main" }} /> : null}
            </ListItemButton>
          );
        })}
      </List>
    </GeekSheet>
  );
}
