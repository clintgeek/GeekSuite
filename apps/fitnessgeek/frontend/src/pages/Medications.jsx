import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Typography, TextField, Button, ButtonBase, Chip, Stack, ToggleButton, FormControl, InputLabel, Select, MenuItem, Alert, Collapse, Autocomplete } from '@mui/material';
import { useToast, useGeekDialogFullScreen } from '@geeksuite/ui';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ChevronIcon from '@mui/icons-material/ChevronRight';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import MedicationIcon from '@mui/icons-material/Medication';
import AddIcon from '@mui/icons-material/Add';
import medsService from '../services/medsService.js';
import { localDateString } from '@geeksuite/utils';
import { LabelPanel, ListRow, Page, EmptyState } from '../components/primitives';
import { tonalColors } from '../theme/theme.jsx';
import PremiumDialog from '../components/primitives/PremiumDialog.jsx';
import { thumbSaveProps } from '../components/BloodPressure/thumbSave.jsx';
import { downloadMedListPdf } from '../components/Medications/medListPdf.js';
import { useToday } from '../hooks/useToday.js';
import { errorMessage } from '../utils/errorMessage.js';
import { shortDay } from '../utils/dates.js';
import { MED_SLOTS, medIdOf, scheduleWords, WEEKDAYS } from '../utils/medSchedule.js';
import { currentMeds, exportText, stoppedMeds, strengthWords, tidyDrugName } from '../utils/medExport.js';

/**
 * Medications: a list of what she takes — the name, the strength and when,
 * in words — and under it, quietly, what she has stopped. Nothing is ticked
 * here: the one tick per time of day is on Today's meal cards.
 *
 * One dialog adds and edits. It asks three things: what it is called (with
 * the drug-name lookup as a hint, never a gate), its strength, and when it is
 * taken (Morning, Afternoon, Evening, Bedtime, or only when needed). "Not
 * every day" opens the weekday picker; "More" holds the type and what it is
 * for, which only the printed list reads.
 */

/** A tappable row in a list of choices (a search result, a suggestion): a
 * 44px+ target under a hairline, no box around it. */
function PickRow({ onClick, children, ...rest }) {
  return (
    <ButtonBase
      onClick={onClick}
      sx={{
        // A row that looks like something to press: the name, then a
        // chevron at the right.
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 2,
        width: '100%',
        textAlign: 'left',
        minHeight: 48,
        py: 1,
        px: 2,
        borderRadius: '8px',
        '&::after': { content: '"›"', fontSize: '1.25rem', lineHeight: 1, color: 'text.secondary' },
        borderTop: (t) => `1px solid ${t.palette.divider}`,
        '&:first-of-type': { borderTop: 0 },
        '&:focus-visible': { outline: (t) => `3px solid ${t.palette.primary.main}`, outlineOffset: 2 },
        '@media (hover: hover)': { '&:hover': { bgcolor: (t) => t.palette.action.hover } },
      }}
      {...rest}
    >
      {children}
    </ButtonBase>
  );
}

// The dialog's choice buttons: rounded, hairline edge; chosen = the soft blue
// wash with a blue edge, so only Save is a filled button in the dialog. Not
// chosen is quiet in both modes, so chosen stands out.
const choiceGridSx = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 2,
  '& .MuiToggleButton-root': {
    minHeight: 48,
    textTransform: 'none',
    fontSize: '1rem',
    borderRadius: '12px',
    border: (t) => `1px solid ${t.palette.divider}`,
    color: 'text.secondary',
    fontWeight: 600,
    '&.Mui-selected, &.Mui-selected:hover': {
      fontWeight: 700,
      bgcolor: (t) => tonalColors(t).bg,
      color: (t) => tonalColors(t).ink,
      borderColor: 'primary.main',
    },
  },
};
const questionSx = { fontSize: '1.125rem', fontWeight: 700, mb: 1 };
const hintSx = { mt: 2, fontSize: '0.9375rem', color: 'text.secondary' };
const groupTitleSx = { fontWeight: 600, fontSize: '0.8125rem', letterSpacing: '0.02em', color: 'text.secondary', lineHeight: 1.2, pb: 1.5, borderBottom: (t) => `1px solid ${t.palette.divider}` };
const rowButtonSx = {
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  width: '100%',
  minHeight: 56,
  py: 2,
  textAlign: 'left',
  borderRadius: '8px',
  '&:focus-visible': { outline: (t) => `3px solid ${t.palette.primary.main}`, outlineOffset: 2 },
  '@media (hover: hover)': { '&:hover': { bgcolor: (t) => t.palette.action.hover } },
};

const disclosureSx = { minHeight: 44, px: 0, fontWeight: 700, textTransform: 'none', fontSize: '1rem' };

/** A closed-by-default section of the dialog: a text button, then what it holds. */
function Disclosure({ id, label, open, onToggle, children }) {
  return (
    <Box>
      <Button
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
        endIcon={<ExpandMoreIcon sx={{ transform: open ? 'rotate(180deg)' : 'none' }} />}
        sx={disclosureSx}
      >
        {label}
      </Button>
      <Collapse in={open} unmountOnExit>
        <Box id={id} sx={{ mt: 2 }}>{children}</Box>
      </Collapse>
    </Box>
  );
}

function SuggestionChips({ suggestions, userTags, onChange }) {
  const selected = new Set(userTags || []);
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap">
      {(suggestions || []).map((tag) => (
        <Chip
          key={tag}
          label={tag}
          color={selected.has(tag) ? 'primary' : 'default'}
          variant={selected.has(tag) ? 'filled' : 'outlined'}
          onClick={() => {
            const next = new Set(selected);
            if (next.has(tag)) next.delete(tag); else next.add(tag);
            onChange(Array.from(next));
          }}
          // These are tappable (onClick above), so the 44px floor applies —
          // MUI's default Chip is 32px high, 24px at size="small".
          sx={{ mb: 1, height: 44 }}
        />
      ))}
    </Stack>
  );
}

const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

export default function Medications() {
  // useToday, not a date read at render: "Stopped yesterday" follows the day.
  const today = useToday();
  const { notify } = useToast();
  const fullScreen = useGeekDialogFullScreen();
  // Add and edit are one dialog.
  const [adding, setAdding] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [lookupDown, setLookupDown] = useState(false);
  // The name a suggestion filled in: no point searching for it again.
  const pickedRef = useRef('');
  const [daysOpen, setDaysOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  // One write at a time: 'save' | 'update' | the id being changed.
  const [busy, setBusy] = useState(null);
  const [formError, setFormError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [drugDetails, setDetails] = useState(null);
  // Counts the lookups: an answer is used only while it is the latest one's.
  const lookupRef = useRef(0);
  const [myMeds, setMyMeds] = useState([]);
  const [editingMed, setEditingMed] = useState(null);

  const [displayName, setDisplayName] = useState('');
  const [strength, setStrength] = useState('');
  const [timesOfDay, setTimesOfDay] = useState([]);
  const [asNeeded, setAsNeeded] = useState(false);
  const [scheduleDays, setScheduleDays] = useState([]);
  const [userTags, setUserTags] = useState([]);
  const [newTag, setNewTag] = useState('');
  const [medType, setMedType] = useState('rx');

  // The drug code and what was looked up by it belong to one name: the one
  // picked, or the one the medication had. Under another name they are
  // another drug's.
  const codedName = selected ? tidyDrugName(selected.name) : editingMed?.display_name;
  const sameDrug = Boolean(codedName) && sameName(displayName, codedName);
  const details = sameDrug ? drugDetails : null;

  // Refill tracking (days supply, days left, run-out) was removed on
  // 2026-09-27, and the dose history, "taken N of M days" and the tick list on
  // this page on 2026-12-29 (Chef: "a list of Rx is nice, but a tracker is
  // more trouble than useful"). The stored fields and dose logs are left
  // alone: saves omit them, and the backend keeps what's there.

  // "Copy text" says whether it worked: a failed copy (no clipboard
  // permission) used to look like success.
  const handleCopyExport = async () => {
    const text = exportText(myMeds);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('No clipboard');
      await navigator.clipboard.writeText(text);
      notify('Copied. Paste it into a message or a note.', { tone: 'success' });
    } catch (_) {
      notify('Couldn’t copy. Try Download PDF instead.', { tone: 'error' });
    }
  };

  const loadMeds = useCallback(() => {
    setListLoading(true);
    // medsService already unwraps the transport envelope — `list()` resolves to
    // the medication array itself, not `{ data: [...] }`.
    // A failed load says so; it used to read "No medications yet".
    return medsService.list()
      .then((r) => { setMyMeds(Array.isArray(r) ? r : []); setLoadError(null); })
      .catch((err) => setLoadError(errorMessage(err, 'Check your connection and try again.')))
      .finally(() => setListLoading(false));
  }, []);

  useEffect(() => { loadMeds(); }, [loadMeds]);

  const selectCandidate = async (c) => {
    setFormError(null);
    setSelected(c);
    setDisplayName(tidyDrugName(c?.name));
    setDetails(null);
    const lookup = ++lookupRef.current;
    try {
      // `getDetails()` resolves to { ingredient, strengths, atcClasses, epcClasses, suggested }.
      const d = await medsService.getDetails(c.rxcui);
      if (lookup === lookupRef.current) setDetails(d);
    } catch (_) {
      // Only suggestions; the form works without them.
    }
  };

  // 1 to 6 days picked is "some days"; none, or all seven, is every day.
  const someDays = !asNeeded && scheduleDays.length > 0 && scheduleDays.length < WEEKDAYS.length;

  const buildPayload = () => ({
    display_name: displayName || selected?.name || '',
    is_supplement: false,
    med_type: medType,
    rxcui: (sameDrug && (selected?.rxcui || editingMed?.rxcui)) || null,
    ingredient_name: (sameDrug && (details?.ingredient?.name || editingMed?.ingredient_name)) || null,
    strength: strength.trim() || null,
    // In the day's order, whatever order they were tapped in.
    times_of_day: asNeeded ? [] : MED_SLOTS.map(({ slot }) => slot).filter((slot) => timesOfDay.includes(slot)),
    schedule_kind: asNeeded ? 'as_needed' : someDays ? 'some_days' : 'daily',
    schedule_days: someDays ? WEEKDAYS.map(({ value }) => value).filter((d) => scheduleDays.includes(d)) : [],
    suggested_indications: (sameDrug && (details?.suggested || editingMed?.suggested_indications)) || [],
    // A reason typed but not yet added with its own button is still what she
    // meant: Save keeps it (it used to be dropped without a word).
    user_indications: newTag.trim() && !userTags.includes(newTag.trim()) ? [...userTags, newTag.trim()] : userTags,
  });

  const saveMedication = async () => {
    if (busy) return;
    const payload = buildPayload();
    setBusy('save');
    setFormError(null);
    try {
      // `save()` resolves to the saved medication itself (`id`, not `_id`).
      const saved = await medsService.save(payload);
      if (!saved) throw new Error('No medication came back');
      setMyMeds((prev) => [saved, ...prev.filter((m) => medIdOf(m) !== medIdOf(saved))]);
      // A clean form for the next one.
      cancelEdit();
    } catch (err) {
      setFormError(errorMessage(err, 'Couldn’t save that medication. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const updateMedication = async () => {
    if (!editingMed || busy) return;
    const payload = buildPayload();
    const editingId = medIdOf(editingMed);
    setBusy('update');
    setFormError(null);
    try {
      const saved = await medsService.update(editingId, payload);
      if (!saved) throw new Error('No medication came back');
      setMyMeds((prev) => prev.map((m) => (medIdOf(m) === editingId ? saved : m)));
      cancelEdit();
    } catch (err) {
      setFormError(errorMessage(err, 'Couldn’t save your changes. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const cancelEdit = () => {
    lookupRef.current += 1;
    setFormError(null);
    setSelected(null);
    setEditingMed(null);
    setDisplayName('');
    setStrength('');
    setTimesOfDay([]);
    setAsNeeded(false);
    setScheduleDays([]);
    setUserTags([]);
    setNewTag('');
    setDetails(null);
    setMedType('rx');
    setAdding(false);
    setDaysOpen(false);
    setMoreOpen(false);
    setSuggestions([]);
    setLookupDown(false);
    pickedRef.current = '';
  };

  const startAdd = () => {
    cancelEdit();
    setAdding(true);
  };

  // Live suggestions while she types a name. RxNorm is a hint, not
  // a gate: whatever she typed can be saved, picked or not, found or not.
  useEffect(() => {
    if (!adding || editingMed) return undefined;
    const query = displayName.trim();
    if (query.length < 2 || query === pickedRef.current) {
      setSuggestions([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const r = await medsService.search(query);
        if (cancelled) return;
        setSuggestions(Array.isArray(r) ? r.slice(0, 6) : []);
        setLookupDown(false);
      } catch (_) {
        if (cancelled) return;
        setSuggestions([]);
        setLookupDown(true);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [displayName, adding, editingMed]);

  const pickSuggestion = (c) => {
    pickedRef.current = tidyDrugName(c?.name);
    setSuggestions([]);
    // Fills the name and keeps the rxcui and details the save path sends.
    selectCandidate(c);
  };

  // A time of day and "only when I need it" can't both be true: picking one
  // lets go of the other.
  const toggleTime = (slot) => {
    setAsNeeded(false);
    setTimesOfDay((prev) => (prev.includes(slot) ? prev.filter((t) => t !== slot) : [...prev, slot]));
  };
  const toggleAsNeeded = () => {
    setAsNeeded((was) => !was);
    setTimesOfDay([]);
  };

  const toggleDay = (day) => {
    setScheduleDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  const startEdit = async (m) => {
    setFormError(null);
    setEditingMed(m);
    setSelected(null);
    setDisplayName(m.display_name || '');
    setStrength(tidyDrugName(m.strength));
    setTimesOfDay(m.times_of_day || []);
    setAsNeeded(m.schedule_kind === 'as_needed');
    const days = m.schedule_kind === 'some_days' ? m.schedule_days || [] : [];
    setScheduleDays(days);
    // Open when it holds something: its days are part of "when".
    setDaysOpen(days.length > 0);
    setUserTags(m.user_indications || []);
    setMedType(m.med_type || 'rx');
    setMoreOpen(false);
    setDetails(null);
    const lookup = ++lookupRef.current;
    if (m.rxcui) {
      try {
        const d = await medsService.getDetails(m.rxcui);
        if (d && lookup === lookupRef.current) setDetails(d);
      } catch (_) {
        // The strengths are only suggestions; the form works without them.
      }
    }
  };

  const undoButton = (onClick) => (
    <Button size="small" sx={{ color: 'inherit', fontWeight: 700, minHeight: 44 }} onClick={onClick}>Undo</Button>
  );

  const replaceMed = (saved) => {
    if (!saved) throw new Error('No medication came back');
    setMyMeds((prev) => prev.map((m) => (medIdOf(m) === medIdOf(saved) ? saved : m)));
  };

  const startAgain = async (med, said = `${med.display_name} is back on your list`) => {
    if (busy) return;
    setBusy(medIdOf(med));
    try {
      replaceMed(await medsService.restart(medIdOf(med), localDateString()));
      notify(said, { tone: 'success' });
    } catch (err) {
      notify(errorMessage(err, 'Couldn’t start that again. Try again.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  // Off the list from today on; it stays under Stopped.
  const stopMed = async (med) => {
    if (busy) return;
    setBusy(medIdOf(med));
    try {
      const saved = await medsService.stop(medIdOf(med), localDateString());
      replaceMed(saved);
      notify(`Moved ${med.display_name} to Stopped`, { tone: 'info', action: undoButton(() => startAgain(saved, 'Undone ✓')) });
    } catch (err) {
      notify(errorMessage(err, 'Couldn’t stop that. Try again.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  // Undo brings back the same medication.
  const restoreMed = async (med) => {
    try {
      const saved = await medsService.restore(medIdOf(med));
      if (!saved) throw new Error('No medication came back');
      setMyMeds((prev) => [saved, ...prev.filter((m) => medIdOf(m) !== medIdOf(saved))]);
      notify('Undone ✓', { tone: 'success' });
    } catch (err) {
      notify(errorMessage(err, 'Couldn’t undo — try again'), { tone: 'error' });
    }
  };

  const removeMed = async (med) => {
    if (busy) return;
    const medId = medIdOf(med);
    setBusy(medId);
    try {
      // Throws on a `false` answer: nothing was removed, so nothing is said to be.
      await medsService.remove(medId);
      setMyMeds((prev) => prev.filter((m) => medIdOf(m) !== medId));
      notify(`Removed ${med.display_name || 'that medication'}`, {
        tone: 'info',
        action: undoButton(() => restoreMed(med)),
      });
    } catch (err) {
      notify(errorMessage(err, 'Couldn’t remove that. Try again.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const current = currentMeds(myMeds);
  const stopped = stoppedMeds(myMeds);
  const dialogOpen = Boolean(adding || editingMed);
  const strengthOptions = (Array.isArray(details?.strengths) ? details.strengths : []).map((s) => tidyDrugName(s.name));
  const pickedDays = WEEKDAYS.filter((d) => scheduleDays.includes(d.value));

  const commitTag = () => {
    const t = newTag.trim();
    if (t && !userTags.includes(t)) setUserTags([...userTags, t]);
    setNewTag('');
  };

  return (
    <Page>
      {/* One big Add, then one dialog. The page's one filled button: full
          width on a phone, its own width from md. */}
      {myMeds.length > 0 && (
        <Button
          variant="contained"
          size="large"
          startIcon={<AddIcon />}
          onClick={startAdd}
          sx={{ minHeight: 56, fontSize: '1.0625rem', width: { xs: '100%', md: 'auto' }, alignSelf: { md: 'flex-start' } }}
        >
          Add a medication
        </Button>
      )}

      {loadError && myMeds.length === 0 ? (
        <Alert
          severity="error"
          action={<Button color="inherit" size="small" sx={{ minHeight: 44 }} onClick={loadMeds}>Try again</Button>}
        >
          Couldn&rsquo;t load your medications. {loadError}
        </Alert>
      ) : listLoading && myMeds.length === 0 ? null : myMeds.length === 0 ? (
        <Box>
          <EmptyState
            icon={MedicationIcon}
            title="No medications yet"
            copy="Keep a list of what you take, to show a doctor or a pharmacist."
            action={(
              <Button variant="contained" size="large" startIcon={<AddIcon />} onClick={startAdd} sx={{ minHeight: 56, width: { xs: '100%', md: 'auto' } }}>
                Add a medication
              </Button>
            )}
          />
        </Box>
      ) : current.length > 0 && (
      <LabelPanel title="What you take" titleComponent="h3">
        <Box component="ul" data-testid="meds-current" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {current.map((m, index) => {
            const strengthText = strengthWords(m);
            // The whole row is one button that opens the dialog, like a food
            // row and a weight row; Remove is inside the dialog.
            return (
              <ListRow component="li" key={medIdOf(m)} first={index === 0} sx={{ py: 0 }}>
                <ButtonBase
                  onClick={() => startEdit(m)}
                  aria-label={`Edit ${m.display_name}`}
                  data-testid="med-row"
                  sx={rowButtonSx}
                >
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: '1rem' }}>
                      {m.display_name}
                      {strengthText && (
                        <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}> {strengthText}</Box>
                      )}
                    </Typography>
                    <Typography data-testid="med-when" sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>
                      {scheduleWords(m)}
                    </Typography>
                  </Box>
                  <ChevronIcon aria-hidden sx={{ color: 'text.secondary', flexShrink: 0 }} />
                </ButtonBase>
              </ListRow>
            );
          })}
        </Box>
      </LabelPanel>
      )}

      {/* The printable list: under the list, and only once there is one.
          `size="small"` renders under the 44px tap floor, so minHeight. */}
      {myMeds.length > 0 && (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', '& .MuiButton-root': { minHeight: 44, minWidth: 44 } }}>
        <Typography sx={{ width: '100%', fontSize: '0.9375rem', color: 'text.secondary' }}>For your doctor</Typography>
        <Button size="small" variant="outlined" onClick={() => downloadMedListPdf(myMeds)}>Download PDF</Button>
        <Button size="small" variant="outlined" onClick={handleCopyExport}>Copy text</Button>
      </Box>
      )}

      {/* What she no longer takes: quiet, and last. */}
      {stopped.length > 0 && (
        <Box component="section" aria-labelledby="meds-stopped" data-testid="meds-stopped">
          <Typography id="meds-stopped" component="h3" sx={groupTitleSx}>Stopped</Typography>
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {stopped.map((m, index) => (
              <ListRow component="li" key={medIdOf(m)} first={index === 0} sx={{ py: 0, display: 'flex', alignItems: 'center', gap: 2 }}>
                <ButtonBase onClick={() => startEdit(m)} aria-label={`Open ${m.display_name}`} sx={{ ...rowButtonSx, justifyContent: 'flex-start', flex: 1, minWidth: 0 }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600, fontSize: '1rem', color: 'text.secondary' }}>{m.display_name}</Typography>
                    <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary' }}>Stopped {shortDay(m.stopped_on, today)}</Typography>
                  </Box>
                </ButtonBase>
                <Button onClick={() => startAgain(m)} disabled={Boolean(busy)} aria-label={`Start ${m.display_name} again`} sx={{ minHeight: 44, flexShrink: 0, fontWeight: 600 }}>
                  Start again
                </Button>
              </ListRow>
            ))}
          </Box>
        </Box>
      )}

      <PremiumDialog
        open={dialogOpen}
        onClose={() => { if (!busy) cancelEdit(); }}
        title={editingMed ? 'Edit medication' : 'Add a medication'}
        icon={MedicationIcon}
        maxWidth="sm"
        {...thumbSaveProps({
          fullScreen,
          save: (
            <Button
              variant="contained"
              onClick={editingMed ? updateMedication : saveMedication}
              disabled={Boolean(busy) || !displayName.trim()}
            >
              {busy ? 'Saving…' : 'Save'}
            </Button>
          ),
          cancel: <Button onClick={cancelEdit} disabled={Boolean(busy)}>Cancel</Button>,
        })}
      >
        <Stack spacing={3} sx={{ mt: 1 }}>
          <Box>
            <Typography component="label" htmlFor="simple-med-name" sx={{ display: 'block', ...questionSx }}>
              What&rsquo;s it called?
            </Typography>
            <TextField
              id="simple-med-name"
              fullWidth
              autoComplete="off"
              placeholder="For example, Lisinopril"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                if (!e.target.value.trim()) { setSelected(null); pickedRef.current = ''; }
              }}
            />
            {suggestions.length > 0 && (
              <Box sx={{ mt: 1.5 }}>
                <Typography sx={{ color: 'text.secondary', fontSize: '0.9375rem', mb: 1 }}>
                  Tap one to use it, or just keep typing.
                </Typography>
                <Stack role="list" aria-label="Suggestions">
                  {suggestions.map((c, idx) => (
                    <PickRow
                      key={`${c.rxcui}-${idx}`}
                      role="listitem"
                      onClick={() => pickSuggestion(c)}
                    >
                      <Typography sx={{ fontWeight: 600, fontSize: '1rem' }}>{tidyDrugName(c.name)}</Typography>
                    </PickRow>
                  ))}
                </Stack>
              </Box>
            )}
            {lookupDown && suggestions.length === 0 && (
              <Typography sx={{ color: 'text.secondary', fontSize: '0.9375rem', mt: 1 }}>
                I can&rsquo;t look names up right now. Type it and save, that&rsquo;s fine.
              </Typography>
            )}
          </Box>

          <Box>
            <Typography component="label" htmlFor="med-strength" sx={{ display: 'block', ...questionSx }}>
              Strength
            </Typography>
            {/* Free text; a medication picked from the lookup offers its
                strengths as choices, and anything else can still be typed. */}
            <Autocomplete
              id="med-strength"
              freeSolo
              disableClearable
              forcePopupIcon={false}
              options={strengthOptions}
              inputValue={strength}
              onInputChange={(e, value) => setStrength(value)}
              renderInput={(params) => <TextField {...params} fullWidth placeholder="For example, 10 mg" />}
            />
          </Box>

          <Box>
            <Typography id="simple-med-when" sx={questionSx}>
              When do you take it?
            </Typography>
            <Box role="group" aria-labelledby="simple-med-when" sx={choiceGridSx}>
              {MED_SLOTS.map(({ slot, label }) => (
                <ToggleButton
                  key={slot}
                  value={slot}
                  selected={timesOfDay.includes(slot)}
                  onChange={() => toggleTime(slot)}
                  color="primary"
                >
                  {label}
                </ToggleButton>
              ))}
              <ToggleButton value="as_needed" selected={asNeeded} onChange={toggleAsNeeded} color="primary" sx={{ gridColumn: '1 / -1' }}>
                Only when I need it
              </ToggleButton>
            </Box>
            {asNeeded && (
              <Typography data-testid="med-when-hint" sx={hintSx}>It stays on your list and is never asked about on Today.</Typography>
            )}
            {!asNeeded && timesOfDay.length === 0 && (
              <Typography data-testid="med-when-hint" sx={hintSx}>No time picked: it goes with the morning ones.</Typography>
            )}
          </Box>

          {/* The two disclosures sit together, so the closed dialog fits a phone. */}
          <Box>
          {!asNeeded && (
            <Disclosure
              id="med-which-days"
              label={!daysOpen && someDays ? `Not every day: ${pickedDays.map((d) => d.short).join(', ')}` : 'Not every day'}
              open={daysOpen}
              onToggle={() => setDaysOpen((o) => !o)}
            >
              <Box role="group" aria-label="Which days?" sx={{ ...choiceGridSx, gridTemplateColumns: 'repeat(4, 1fr)', '& .MuiToggleButton-root': { ...choiceGridSx['& .MuiToggleButton-root'], px: 0 } }}>
                {WEEKDAYS.map(({ value, short, name }) => (
                  <ToggleButton key={value} value={value} aria-label={name} selected={scheduleDays.includes(value)} onChange={() => toggleDay(value)} color="primary">
                    {short}
                  </ToggleButton>
                ))}
              </Box>
              <Typography sx={hintSx}>Pick the days you take it. With none picked, it&rsquo;s every day.</Typography>
            </Disclosure>
          )}

          {/* What only the printed list reads. */}
          <Disclosure id="med-more-details" label="More" open={moreOpen} onToggle={() => setMoreOpen((o) => !o)}>
            <Stack spacing={4}>
              <FormControl fullWidth>
                <InputLabel id="type-label">Type</InputLabel>
                <Select labelId="type-label" label="Type" value={medType} onChange={(e) => setMedType(e.target.value)}>
                  <MenuItem value="rx">Prescription</MenuItem>
                  <MenuItem value="otc">Over the counter</MenuItem>
                  <MenuItem value="supplement">Supplement</MenuItem>
                </Select>
              </FormControl>

              <Box>
                <Typography sx={{ fontSize: '0.9375rem', color: 'text.secondary' }}>What it&rsquo;s for</Typography>
                {((details?.suggested?.length || 0) > 0) && (
                  <SuggestionChips suggestions={details.suggested} userTags={userTags} onChange={setUserTags} />
                )}
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                  {userTags.filter((tag) => !(details?.suggested || []).includes(tag)).map((tag) => (
                    <Chip
                      key={tag}
                      label={tag}
                      onDelete={() => setUserTags((prev) => prev.filter((t) => t !== tag))}
                      sx={{ height: 44 }}
                    />
                  ))}
                </Stack>
                <Stack direction="row" spacing={2} sx={{ mt: 1, alignItems: 'stretch' }}>
                  <TextField
                    size="small"
                    fullWidth
                    label="Add what it’s for"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitTag(); } }}
                  />
                  {/* Beside the box, and small: full width under it, it read as a
                      second Save right above the real one. */}
                  <Button variant="outlined" onClick={commitTag} disabled={!newTag.trim()} sx={{ minHeight: 44, minWidth: 72, flexShrink: 0 }}>Add</Button>
                </Stack>
              </Box>
            </Stack>
          </Disclosure>
          </Box>

          {formError && <Alert severity="error">{formError}</Alert>}

          {/* Stopping keeps it on the page, under Stopped; Remove, last and
              quiet, is for mistakes. */}
          {editingMed && (
            <Stack spacing={5} sx={{ borderTop: (t) => `1px solid ${t.palette.divider}`, pt: 4 }}>
              <Box>
                <Button
                  variant="outlined"
                  data-testid="med-stop"
                  disabled={Boolean(busy)}
                  onClick={() => { const med = editingMed; cancelEdit(); if (med.stopped_on) startAgain(med); else stopMed(med); }}
                  sx={{ minHeight: 48, fontWeight: 600 }}
                >
                  {editingMed.stopped_on ? 'Start taking it again' : 'I’ve stopped taking this'}
                </Button>
                <Typography sx={hintSx}>
                  {editingMed.stopped_on
                    ? `Stopped ${shortDay(editingMed.stopped_on, today)}.`
                    : 'It moves to Stopped, at the foot of the list. You can start it again.'}
                </Typography>
              </Box>
              <Box>
                <Button
                  startIcon={<DeleteIcon aria-hidden />}
                  aria-label={`Remove ${editingMed.display_name}`}
                  data-testid="med-remove"
                  disabled={Boolean(busy)}
                  onClick={() => { const med = editingMed; cancelEdit(); removeMed(med); }}
                  sx={{ minHeight: 44, px: 1, ml: -1, fontWeight: 600, textTransform: 'none', color: 'error.main' }}
                >
                  Remove this medication
                </Button>
                <Typography sx={{ ...hintSx, mt: 0 }}>Only if it was added by mistake.</Typography>
              </Box>
            </Stack>
          )}
        </Stack>
      </PremiumDialog>
    </Page>
  );
}
