/**
 * BookGeek settings view — the "profile" pane behind the sidebar's Settings.
 *
 * Real MUI page (DOCS/MOBILE_UI_PLAN.md §3.4): Account, Send to device,
 * Shelves, Opens on (the default shelf, saved when picked), Library
 * assistant, Recently deleted, and — folded behind one tap since the
 * overnight pass of 2026-11-29 — Library maintenance (Goodreads import and
 * dedupe, Calibre rescan, the comics scan, the AI service check). Each is a
 * caption-labeled section separated by dividers. Sign-out and "back to library" are gone;
 * the top bar's account menu owns both. State stays in `App`; this
 * component only renders what it is given.
 */
import React, { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import FormControl from "@mui/material/FormControl";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import InputLabel from "@mui/material/InputLabel";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import FormControlLabel from "@mui/material/FormControlLabel";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { loginRedirect } from "@geeksuite/auth";
import { GeekEmptyState, GeekErrorState, useToast } from "@geeksuite/ui";
import { displayNameFrom, initialsFrom, secondaryFrom } from "../utils/userDisplay";

/** Uppercase, letter-spaced section label — the "h3" of this page without
 * borrowing the display serif (identity type is reserved for >=18px). */
function SectionLabel({ children }) {
  return (
    <Typography
      component="h3"
      variant="overline"
      sx={{ display: "block", color: "text.muted", letterSpacing: "0.08em", fontWeight: 600 }}
    >
      {children}
    </Typography>
  );
}

function SpinnerButton({ loading, children, ...props }) {
  return (
    <Button {...props} disabled={props.disabled || loading}>
      {loading ? <CircularProgress size={20} color="inherit" sx={{ mr: children ? 1 : 0 }} /> : null}
      {children}
    </Button>
  );
}

/** The comics scan's counts as one sentence; the quiet parts are left out. */
export function comicsScanMessage(s = {}) {
  const n = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const parts = [`${n(s.added)} added`, `${n(s.updated)} updated`, `${n(s.unchanged)} unchanged`];
  if (n(s.missing)) parts.push(`${n(s.missing)} no longer in the folder`);
  if (n(s.skipped)) parts.push(`${n(s.skipped)} skipped`);
  return `Comics folder: ${parts.join(", ")}.`;
}

export default function SettingsView({
  // Settings → Recently deleted (views/settings/RecentlyDeleted.jsx), passed
  // in by the route so this view stays free of data fetching.
  recentlyDeleted = null,
  aiStatus,
  aiStatusError,
  aiStatusLoading,
  authError,
  authLoading,
  calibreRescanError,
  calibreRescanLoading,
  calibreRescanSummary,
  // The comics folder scan: only on a server that has one (hooks/useSettings).
  comicsEnabled = false,
  comicsScanError = null,
  comicsScanLoading = false,
  comicsScanSummary = null,
  handleComicsScan,
  customShelves,
  defaultShelfPref,
  deviceWordInput,
  goodreadsDedupeError,
  goodreadsDedupeLoading,
  goodreadsDedupeSummary,
  goodreadsFile,
  goodreadsImportError,
  goodreadsImportLoading,
  goodreadsImportSummary,
  handleAddCustomShelf,
  handleCalibreRescan,
  handleCheckAiStatus,
  handleDeleteCustomShelf,
  handleGoodreadsDedupe,
  handleToggleLibraryAssistant,
  handleGoodreadsFileChange,
  handleGoodreadsImport,
  handleLogout, // eslint-disable-line no-unused-vars -- top bar's account menu owns sign-out now
  handleSaveDefaultShelf,
  handleSaveProfile,
  kindleEmailInput,
  libraryAssistantPref = false,
  libraryAssistantSaving = false,
  newShelfLabel,
  prefSaveError,
  prefSaveLoading,
  prefSaveMessage,
  profileError,
  profileLoading,
  profileMessage,
  setActiveView,
  setAuthError,
  setAuthLoading,
  setDefaultShelfPref,
  setDeviceWordInput,
  setKindleEmailInput,
  setNewShelfLabel,
  shelfEditError,
  shelfEditLoading,
  shelves,
  user,
}) {
  const { notify } = useToast();
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);

  // Terminal notices for the page's async actions (TODO_ORDER #15): each of
  // these is reset to null at the start of its handler, so a fresh non-null
  // value is always a real transition and fires exactly once. The copy is
  // unchanged from the inline Alert/FormHelperText it replaces.
  useEffect(() => {
    if (profileMessage) notify(profileMessage, { tone: "success" });
  }, [profileMessage, notify]);
  useEffect(() => {
    if (profileError) notify(profileError, { tone: "error" });
  }, [profileError, notify]);

  useEffect(() => {
    if (prefSaveMessage) notify(prefSaveMessage, { tone: "success" });
  }, [prefSaveMessage, notify]);
  useEffect(() => {
    if (prefSaveError) notify(prefSaveError, { tone: "error" });
  }, [prefSaveError, notify]);

  useEffect(() => {
    if (shelfEditError) notify(shelfEditError, { tone: "error" });
  }, [shelfEditError, notify]);

  // Import/dedupe/rescan are the suite's "long-running job" pattern: the
  // SpinnerButton's loading state stays inline (it is progress, not a
  // notice), but the terminal summary/error is a toast, same as everywhere
  // else. Summaries are multi-metric, so they get a longer read time.
  useEffect(() => {
    if (!goodreadsImportSummary) return;
    const s = goodreadsImportSummary;
    notify(
      `Imported: ${s.updated ?? 0} updated, ${s.created ?? 0} created, ${s.matched ?? 0} matched to existing, ${s.skippedNoMatch ?? 0} with no usable data.`,
      { tone: "success", duration: 8000 }
    );
  }, [goodreadsImportSummary, notify]);
  useEffect(() => {
    if (goodreadsImportError) notify(goodreadsImportError, { tone: "error" });
  }, [goodreadsImportError, notify]);

  useEffect(() => {
    if (!goodreadsDedupeSummary) return;
    const s = goodreadsDedupeSummary;
    notify(
      `Merged ${s.merged ?? 0} of ${s.candidates ?? 0} Goodreads-only books; updated ${s.updatedPrimary ?? 0} primaries; ${s.skippedNoPrimary ?? 0} skipped with no primary match.`,
      { tone: "success", duration: 8000 }
    );
  }, [goodreadsDedupeSummary, notify]);
  useEffect(() => {
    if (goodreadsDedupeError) notify(goodreadsDedupeError, { tone: "error" });
  }, [goodreadsDedupeError, notify]);

  useEffect(() => {
    if (!calibreRescanSummary) return;
    const s = calibreRescanSummary;
    notify(
      `Scanned ${s.rows ?? 0} entries; attached to ${s.attachedExisting ?? 0} existing books; created ${s.createdNew ?? 0} new; skipped ${s.skippedNoFiles ?? 0} with no files.`,
      { tone: "success", duration: 8000 }
    );
  }, [calibreRescanSummary, notify]);
  useEffect(() => {
    if (calibreRescanError) notify(calibreRescanError, { tone: "error" });
  }, [calibreRescanError, notify]);

  useEffect(() => {
    if (!comicsScanSummary) return;
    notify(comicsScanMessage(comicsScanSummary), { tone: "success", duration: 8000 });
  }, [comicsScanSummary, notify]);
  useEffect(() => {
    if (comicsScanError) notify(comicsScanError, { tone: "error" });
  }, [comicsScanError, notify]);

  if (!user) {
    return (
      <Box sx={{ maxWidth: 720, mx: "auto", px: 2 }}>
        <GeekEmptyState
          title="Sign in to manage your account"
          description="Sign in with your baseGeek account to enable BookGeek features tied to your profile: Kindle send-to-device, shelves, and library preferences."
          action={
            <>
              <Button
                variant="contained"
                disabled={authLoading}
                onClick={() => {
                  setAuthLoading(true);
                  setAuthError(null);
                  loginRedirect("bookgeek", window.location.href, "login");
                }}
              >
                {authLoading ? "Redirecting…" : "Sign in"}
              </Button>
              <Button variant="text" onClick={() => setActiveView("library")}>
                Cancel
              </Button>
            </>
          }
        >
          {authError ? (
            <Alert severity="error" variant="standard" sx={{ mt: 2, textAlign: "left" }}>
              {authError}
            </Alert>
          ) : null}
        </GeekEmptyState>
      </Box>
    );
  }

  const nonAllShelves = shelves.filter((s) => s.id !== "all");

  return (
    <Box sx={{ maxWidth: 720, mx: "auto", px: 2, pb: 4 }}>
      <Stack divider={<Divider sx={{ my: 3 }} />} spacing={3}>
        {/* Account */}
        <Stack spacing={1.5}>
          <SectionLabel>Account</SectionLabel>
          <Stack direction="row" alignItems="center" spacing={2}>
            <Avatar sx={{ width: 44, height: 44, bgcolor: "primary.main", color: "primary.contrastText" }}>
              {initialsFrom(user)}
            </Avatar>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body1" sx={{ fontWeight: 500 }} noWrap>
                {displayNameFrom(user)}
              </Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }} noWrap>
                {secondaryFrom(user)}
              </Typography>
            </Box>
          </Stack>
        </Stack>

        {/* Send to device */}
        <Box component="form" id="settings-send-to-device-form" onSubmit={handleSaveProfile}>
          <Stack spacing={1.5}>
            <SectionLabel>Send to device</SectionLabel>
            <TextField
              label="Kindle email address"
              type="email"
              placeholder="yourname@kindle.com"
              value={kindleEmailInput}
              onChange={(e) => setKindleEmailInput(e.target.value)}
              fullWidth
            />
            <TextField
              label="Device word"
              placeholder="mustang"
              value={deviceWordInput}
              onChange={(e) => setDeviceWordInput(e.target.value.toLowerCase())}
              helperText="Used on your e-reader at /download-basket to fetch your basket."
              fullWidth
            />
            <Box>
              <SpinnerButton type="submit" variant="contained" loading={profileLoading}>
                Save
              </SpinnerButton>
            </Box>
          </Stack>
        </Box>

        {/* Shelves */}
        <Stack spacing={1.5}>
          <SectionLabel>Shelves</SectionLabel>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Add your own shelves alongside the built-in ones. They show in the sidebar with a
            book icon.
          </Typography>
          {customShelves.length > 0 ? (
            <List disablePadding>
              {customShelves.map((shelf) => (
                <ListItem
                  key={shelf.id}
                  disableGutters
                  sx={{ minHeight: 44, py: 0.5 }}
                  secondaryAction={
                    <IconButton
                      edge="end"
                      aria-label={`Remove shelf ${shelf.label}`}
                      title="Remove shelf"
                      onClick={() => handleDeleteCustomShelf(shelf.id)}
                      disabled={shelfEditLoading}
                      sx={{ width: 44, height: 44 }}
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  }
                >
                  <Box
                    aria-hidden="true"
                    sx={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      bgcolor: "shelf.custom",
                      mr: 1.5,
                      flexShrink: 0,
                    }}
                  />
                  <Typography variant="body2">{shelf.label}</Typography>
                </ListItem>
              ))}
            </List>
          ) : null}
          <Box component="form" id="settings-add-shelf-form" onSubmit={handleAddCustomShelf}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
              <TextField
                label="New shelf"
                value={newShelfLabel}
                onChange={(e) => setNewShelfLabel(e.target.value)}
                inputProps={{ maxLength: 40 }}
                sx={{ minWidth: 220 }}
              />
              <SpinnerButton
                type="submit"
                variant="contained"
                loading={shelfEditLoading}
                disabled={!newShelfLabel.trim()}
              >
                Add
              </SpinnerButton>
            </Stack>
          </Box>
        </Stack>

        {/* Default shelf — saved the moment it is picked (no Save button). */}
        <Stack spacing={1.5}>
          <SectionLabel>Opens on</SectionLabel>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            The shelf the library shows when you open BookGeek.
          </Typography>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <FormControl sx={{ minWidth: 220 }}>
              <InputLabel id="default-shelf-label">Default shelf</InputLabel>
              <Select
                labelId="default-shelf-label"
                label="Default shelf"
                value={defaultShelfPref}
                disabled={prefSaveLoading}
                onChange={(e) => {
                  setDefaultShelfPref(e.target.value);
                  handleSaveDefaultShelf?.(e.target.value);
                }}
              >
                {shelves.map((shelf) => (
                  <MenuItem key={shelf.id} value={shelf.id}>
                    {shelf.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            {prefSaveLoading ? <CircularProgress size={20} aria-label="Saving" /> : null}
          </Stack>
        </Stack>

        {/* AI */}
        <Stack spacing={1.5}>
          <SectionLabel>Library assistant</SectionLabel>

          {/* The library assistant (DOCS/AI_IDEAS.md #4). Off by default and
              per user: with it off the app never sends either AI query, and
              the gateway answers with its deterministic fallback even if it
              somehow did. */}
          <FormControlLabel
            control={
              <Switch
                checked={Boolean(libraryAssistantPref)}
                disabled={libraryAssistantSaving}
                onChange={(e) => handleToggleLibraryAssistant?.(e.target.checked)}
                inputProps={{ "aria-describedby": "library-assistant-help" }}
              />
            }
            label="Library assistant"
            sx={{ minHeight: 44, ml: 0, mr: 0 }}
          />
          <Typography
            id="library-assistant-help"
            variant="body2"
            sx={{ color: "text.secondary", mt: -1 }}
          >
            Adds a &ldquo;What next?&rdquo; shelf to the library and a
            &ldquo;Draft description &amp; tags&rdquo; button to the edit dialog.
            Both are drafts, marked AI-drafted, and nothing is saved until you
            save it. Titles, authors, tags and your ratings are sent to the
            suite&rsquo;s AI provider; reviews and reading progress are not.
          </Typography>
        </Stack>

        {recentlyDeleted}

        {/* Library maintenance — one-off and household jobs, folded away
            (overnight 2026-11-29): reading doesn't need them, and a reader
            who isn't the librarian shouldn't have to scroll past them. */}
        <Stack spacing={1.5}>
          <Button
            variant="text"
            onClick={() => setMaintenanceOpen((v) => !v)}
            aria-expanded={maintenanceOpen}
            aria-controls="settings-maintenance"
            endIcon={<ExpandMoreIcon sx={{ transform: maintenanceOpen ? "rotate(180deg)" : "none", transition: "transform 150ms" }} />}
            sx={{ alignSelf: "flex-start", minHeight: 44, px: 0, color: "text.secondary", textTransform: "none", fontWeight: 600 }}
          >
            Library maintenance
          </Button>
          {maintenanceOpen ? (
            <Stack id="settings-maintenance" spacing={3}>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Imports and scans for the whole library. You won&rsquo;t need these to read.
              </Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} md={4}>
                  <Stack spacing={1} sx={{ height: "100%" }}>
                    <Typography variant="body1" sx={{ fontWeight: 500 }}>
                      Goodreads import
                    </Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary" }}>
                      Upload your Goodreads library CSV export to import ratings, shelves, and read
                      dates onto your existing books.
                    </Typography>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                      <Button variant="outlined" component="label">
                        Choose file…
                        <input
                          type="file"
                          accept=".csv,text/csv"
                          hidden
                          onChange={handleGoodreadsFileChange}
                        />
                      </Button>
                      {goodreadsFile ? (
                        <Typography variant="body2" sx={{ color: "text.secondary" }} noWrap>
                          {goodreadsFile.name}
                        </Typography>
                      ) : null}
                    </Stack>
                    <Box>
                      <SpinnerButton
                        variant="contained"
                        loading={goodreadsImportLoading}
                        disabled={!goodreadsFile}
                        onClick={handleGoodreadsImport}
                      >
                        Import
                      </SpinnerButton>
                    </Box>
                  </Stack>
                </Grid>

                <Grid item xs={12} md={4}>
                  <Stack spacing={1} sx={{ height: "100%" }}>
                    <Typography variant="body1" sx={{ fontWeight: 500 }}>
                      Goodreads dedupe
                    </Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary" }}>
                      Merge Goodreads-only records into the matching primary book already in your
                      library.
                    </Typography>
                    <Box>
                      <SpinnerButton
                        variant="contained"
                        loading={goodreadsDedupeLoading}
                        onClick={handleGoodreadsDedupe}
                      >
                        Merge duplicates
                      </SpinnerButton>
                    </Box>
                  </Stack>
                </Grid>

                <Grid item xs={12} md={4}>
                  <Stack spacing={1} sx={{ height: "100%" }}>
                    <Typography variant="body1" sx={{ fontWeight: 500 }}>
                      Calibre rescan
                    </Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary" }}>
                      Walks your on-disk BookGeek library and attaches files to existing books,
                      marking them as owned, or creates new records if nothing matches.
                    </Typography>
                    <Box>
                      <SpinnerButton
                        variant="contained"
                        loading={calibreRescanLoading}
                        onClick={handleCalibreRescan}
                      >
                        Rescan library
                      </SpinnerButton>
                    </Box>
                  </Stack>
                </Grid>

                {comicsEnabled ? (
                  <Grid item xs={12} md={4}>
                    <Stack spacing={1} sx={{ height: "100%" }}>
                      <Typography variant="body1" sx={{ fontWeight: 500 }}>
                        Comics folder
                      </Typography>
                      <Typography variant="body2" sx={{ color: "text.secondary" }}>
                        Adds the volumes in the comics folder to your library, where they are. It
                        runs by itself every few minutes; this looks now.
                      </Typography>
                      <Box>
                        <SpinnerButton
                          variant="contained"
                          loading={comicsScanLoading}
                          onClick={handleComicsScan}
                          sx={{ minHeight: 44 }}
                        >
                          Scan comics folder
                        </SpinnerButton>
                      </Box>
                    </Stack>
                  </Grid>
                ) : null}
              </Grid>
              <Stack spacing={1}>
                <Typography variant="body1" sx={{ fontWeight: 500 }}>
                  AI service
                </Typography>
                <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
                  <SpinnerButton variant="outlined" loading={aiStatusLoading} onClick={handleCheckAiStatus}>
                    Check
                  </SpinnerButton>
                  {aiStatus ? (
                    <Typography variant="body2" sx={{ color: "text.secondary" }}>
                      AI: <strong>{aiStatus.enabled ? "enabled" : "disabled"}</strong> · key:{" "}
                      {aiStatus.apiKeyConfigured ? "configured" : "missing"}
                    </Typography>
                  ) : null}
                </Stack>
                {aiStatusError ? (
                  <GeekErrorState
                    compact
                    align="start"
                    title="Could not check AI status"
                    error={aiStatusError}
                    onRetry={handleCheckAiStatus}
                  />
                ) : null}
              </Stack>
            </Stack>
          ) : null}
        </Stack>
      </Stack>
    </Box>
  );
}
