/**
 * EditMetadataDialog — the old in-place 11px edit mode as a real form.
 *
 * Two groups since the overnight pass of 2026-11-29 (FRICTION_REVIEW
 * BookGeek #5): "Just for you" first (rating, review, last read, my tags,
 * all per reader) and "About the book" after (the shared catalog fields), so
 * your review no longer sits one field below the ISBN that changes the book
 * for everyone. Same fields, same save.
 *
 * Every field `beginEditForSelectedBook` puts in `editDraft` has a control
 * here, all of them 16px `TextField`s (no iOS zoom). Save and Cancel call the
 * same App handlers; the ✕ cancels too, and is suppressed while saving.
 *
 * "Draft description & tags" (AI idea #4, behind the Library assistant switch)
 * fills the Description and My tags fields from `draftBookMetadata` and marks them
 * AI-drafted. It writes nothing: the draft lands in the form, the user edits
 * it, and Save goes through the same `updateBook` mutation a hand-typed edit
 * does.
 */
import React, { useState } from "react";
import { Box, Button, Chip, Rating, TextField, Typography } from "@mui/material";
import { AutoAwesome as SparkleIcon } from "@mui/icons-material";
import { GeekDialog } from "@geeksuite/ui";
import { ratingLine } from "@geeksuite/collection";
import { metadataDraftProvenanceLine } from "../../utils/libraryAssistant";

export default function EditMetadataDialog({
  open,
  editDraft,
  editError,
  editSaving,
  setEditDraft,
  handleSaveEditForSelectedBook,
  cancelEditForSelectedBook,
  // The library assistant. Absent (or `false`) means the button is not shown at
  // all — the switch in Settings is the only way it appears.
  metadataDraftEnabled = false,
  metadataDraftLoading = false,
  metadataDraftError = null,
  metadataDraftProvenance = null,
  handleDraftMetadata,
}) {
  const draft = editDraft || {};
  const [ratingHover, setRatingHover] = useState(null);
  const setField = (key) => (event) =>
    setEditDraft((prev) => ({ ...(prev || {}), [key]: event.target.value }));

  const provenanceLine = metadataDraftProvenanceLine(metadataDraftProvenance);

  return (
    <GeekDialog
      open={open}
      onClose={cancelEditForSelectedBook}
      title="Edit metadata"
      disableClose={editSaving}
      maxWidth="sm"
      primaryAction={
        <Button variant="contained" onClick={handleSaveEditForSelectedBook} disabled={editSaving}>
          {editSaving ? "Saving…" : "Save"}
        </Button>
      }
      secondaryAction={
        <Button onClick={cancelEditForSelectedBook} disabled={editSaving}>
          Cancel
        </Button>
      }
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 2, pt: 1 }}>
        {editError ? (
          <Typography variant="body2" sx={{ color: "error.main" }}>
            {editError}
          </Typography>
        ) : null}

        <Box sx={{ mt: 1 }}>
          <Typography id="edit-yours" variant="overline" component="h3" sx={{ display: "block", color: "text.muted", letterSpacing: "0.08em", fontWeight: 600, lineHeight: 1.6 }}>
            Just for you
          </Typography>
          <Typography variant="caption" component="p" sx={{ color: "text.secondary" }}>
            Your rating, review, tags and last-read date. Nobody else sees them.
          </Typography>
        </Box>
        <Box>
          <Typography variant="caption" component="p" sx={{ color: "text.muted", mb: 0.5 }}>
            Rating
          </Typography>
          <Rating
            name="book-rating"
            precision={0.5}
            value={draft.rating === "" || draft.rating == null ? null : Number(draft.rating)}
            onChange={(event, next) =>
              setEditDraft((prev) => ({
                ...(prev || {}),
                rating: next == null ? "" : String(next),
              }))
            }
            onChangeActive={(event, hovered) => setRatingHover(hovered > 0 ? hovered : null)}
            getLabelText={(value) => ratingLine(value) || "Not rated"}
            // 44px stars: each star is a tap target (harness scene 08-edit-metadata-draft)
            sx={{ fontSize: 44 }}
          />
          {/* The shared labels (@geeksuite/collection): the hovered star, else the rating. */}
          <Typography aria-live="polite" variant="body2" sx={{ color: "text.secondary", minHeight: "1.5em" }}>
            {ratingLine(ratingHover ?? (draft.rating === "" || draft.rating == null ? null : Number(draft.rating))) || "Not rated"}
          </Typography>
        </Box>
        <TextField
          label="Review"
          value={draft.review || ""}
          onChange={setField("review")}
          fullWidth
          multiline
          minRows={4}
        />
        {/* `dateFinished`, relabelled (Chef, 2026-10-08). Blank clears it. */}
        <TextField
          label="Last read"
          type="date"
          value={draft.dateFinished || ""}
          onChange={setField("dateFinished")}
          InputLabelProps={{ shrink: true }}
          helperText="Leave blank if you haven't read it."
        />
        <TextField
          label="My tags"
          helperText="Comma-separated. Yours, shown as you type them; an import never changes them."
          value={draft.myTags || ""}
          onChange={setField("myTags")}
          fullWidth
        />
        <Box sx={{ mt: 1 }}>
          <Typography id="edit-book" variant="overline" component="h3" sx={{ display: "block", color: "text.muted", letterSpacing: "0.08em", fontWeight: 600, lineHeight: 1.6 }}>
            About the book
          </Typography>
          <Typography variant="caption" component="p" sx={{ color: "text.secondary" }}>
            Shared: a change here changes the book for everyone.
          </Typography>
        </Box>
        <TextField label="Title" value={draft.title || ""} onChange={setField("title")} fullWidth />
        <TextField
          label="Authors"
          helperText="Comma-separated"
          value={draft.authors || ""}
          onChange={setField("authors")}
          fullWidth
        />
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
          <TextField label="Publisher" value={draft.publisher || ""} onChange={setField("publisher")} />
          <TextField
            label="Published"
            type="date"
            value={draft.publishedDate || ""}
            onChange={setField("publishedDate")}
            InputLabelProps={{ shrink: true }}
          />
          <TextField label="Language" value={draft.language || ""} onChange={setField("language")} />
          <TextField label="Goodreads ID" value={draft.goodreadsId || ""} onChange={setField("goodreadsId")} />
          <TextField label="ISBN" value={draft.isbn || ""} onChange={setField("isbn")} />
          <TextField label="ISBN13" value={draft.isbn13 || ""} onChange={setField("isbn13")} />
        </Box>
        {metadataDraftEnabled ? (
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
            <Button
              variant="outlined"
              startIcon={<SparkleIcon />}
              onClick={handleDraftMetadata}
              disabled={metadataDraftLoading || editSaving}
              sx={{ minHeight: 44 }}
            >
              {metadataDraftLoading ? "Drafting…" : "Draft description & tags"}
            </Button>
            {metadataDraftProvenance ? (
              <Chip
                icon={<SparkleIcon />}
                label="AI-drafted"
                size="small"
                variant="outlined"
                sx={{ height: 22, "& .MuiChip-label": { fontSize: "0.75rem", px: 0.75 } }}
              />
            ) : null}
            {provenanceLine ? (
              <Typography variant="caption" sx={{ color: "text.muted", width: "100%" }}>
                {provenanceLine}
              </Typography>
            ) : null}
            {metadataDraftError ? (
              <Typography role="status" variant="caption" sx={{ color: "error.main", width: "100%" }}>
                {metadataDraftError}
              </Typography>
            ) : null}
          </Box>
        ) : null}

        <TextField
          label="Description"
          value={draft.description || ""}
          onChange={setField("description")}
          fullWidth
          multiline
          minRows={3}
        />
      </Box>
    </GeekDialog>
  );
}
