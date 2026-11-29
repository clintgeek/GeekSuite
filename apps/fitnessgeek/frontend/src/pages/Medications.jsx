import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Typography, TextField, Button, ButtonBase, Chip, Stack, ToggleButton, ToggleButtonGroup, FormControl, InputLabel, Select, MenuItem, Alert, Collapse } from '@mui/material';
import { useToast, useGeekDialogFullScreen } from '@geeksuite/ui';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ChevronIcon from '@mui/icons-material/ChevronRight';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import MedicationIcon from '@mui/icons-material/Medication';
import AddIcon from '@mui/icons-material/Add';
import medsService from '../services/medsService.js';
import { localDateString, localDateStringDaysAgo } from '@geeksuite/utils';
import { Surface, LabelPanel, ListRow, Page, EmptyState } from '../components/primitives';
import { createFitnessTheme, tonalColors } from '../theme/theme.jsx';
import PremiumDialog from '../components/primitives/PremiumDialog.jsx';
import { thumbSaveProps } from '../components/BloodPressure/thumbSave.jsx';
import MedsChecklist from '../components/Home/MedsChecklist.jsx';
import { useMedsToday, announceMedsChanged } from '../hooks/useMedsToday.js';
import { useToday } from '../hooks/useToday.js';
import { errorMessage } from '../utils/errorMessage.js';
import { shortDay } from '../utils/dates.js';

const TIME_OPTIONS = ['morning', 'afternoon', 'evening', 'bedtime'];

// The exported PDF is a printout: it takes its inks from the light theme (no
// literal colours here), whatever mode the app is in.
const PRINT = createFitnessTheme('light').palette;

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

// A medication with no time of day set is one daily dose (checkIns.js). It
// used to match none of the four slot groups below, so it saved and then
// vanished from the list: no way to see, edit or remove it (REVIEW B14).
const hasNoTime = (m) => !(m.times_of_day || []).length;
const MED_GROUPS = [
  { key: 'daily', label: 'Daily', match: hasNoTime },
  ...TIME_OPTIONS.map((slot) => ({ key: slot, label: slot, match: (m) => (m.times_of_day || []).includes(slot) })),
];

// "When do you take it?" (UX review L16), mapped onto the stored
// `times_of_day` slots (MED_TIME_OF_DAY in @geeksuite/schemas):
//   Morning → 'morning', Midday → 'afternoon', Evening → 'evening',
//   Bedtime → 'bedtime'. Any of the four can be picked together.
//   Once a day → no slots at all (`[]`). That is already what "one daily
//   dose" means everywhere: medsChecklist (utils/checkIns.js) gives it one
//   tick with no time label, and the list shows it under "Daily". So
//   picking Once a day clears the times, and picking a time clears Once a day.
const TIME_CHOICES = [
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Midday' },
  { value: 'evening', label: 'Evening' },
  { value: 'bedtime', label: 'Bedtime' },
];
// The list's group names, in the same words as the form — ("Midday", never the stored key "afternoon").
// The drug database writes "Lisinopril 10 MG Oral Tablet". People write
// "Lisinopril 10 mg tablet". Display only; the rxcui carries the identity.
const UNIT_WORD = { MG: 'mg', MCG: 'mcg', ML: 'mL', GM: 'g', MEQ: 'mEq', HR: 'hr', UNT: 'units' };
export const tidyDrugName = (name) => String(name || '')
  .replace(/\b(MG|MCG|ML|GM|MEQ|HR|UNT)\b/g, (m) => UNIT_WORD[m])
  .replace(/\bOral (Tablet|Capsule|Solution|Suspension)\b/g, (m, form) => form.toLowerCase())
  .replace(/\b(Extended Release|Delayed Release|Tablet|Capsule|Solution|Suspension|Injection|Cream|Ointment|Patch|Spray)\b/g, (m) => m.toLowerCase())
  .trim();

const SLOT_WORD = { daily: 'Once a day', morning: 'Morning', afternoon: 'Midday', evening: 'Evening', bedtime: 'Bedtime' };

const TYPE_ORDER = { rx: 0, otc: 1, supplement: 2 };
const byTypeThenName = (a, b) => {
  const tA = (a.med_type || 'rx');
  const tB = (b.med_type || 'rx');
  if (TYPE_ORDER[tA] !== TYPE_ORDER[tB]) return TYPE_ORDER[tA] - TYPE_ORDER[tB];
  return (a.display_name || '').localeCompare(b.display_name || '');
};

// The fields a medication is saved with: what Undo re-creates a removed one from.
const MED_INPUT_KEYS = ['display_name', 'is_supplement', 'med_type', 'rxcui', 'ingredient_name', 'brand_name', 'form', 'route', 'strength', 'dose_value', 'dose_unit', 'sig', 'times_of_day', 'suggested_indications', 'user_indications', 'notes'];
const medInputFrom = (med) => {
  const input = {};
  for (const key of MED_INPUT_KEYS) {
    if (med[key] !== undefined && med[key] !== null) input[key] = med[key];
  }
  return input;
};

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

export default function Medications() {
  // Today's doses — the dose log had a backend and no UI until now.
  // useToday, not a date read at render: a resumed PWA must tick today (B3).
  const today = useToday();
  // The page's checklist can tick yesterday too, for a dose she forgot to
  // tick last night (L23). Worked out from `today`, so it moves with it.
  const [day, setDay] = useState('today');
  const yesterday = localDateStringDaysAgo(1, new Date(`${today}T12:00:00`));
  const doses = useMedsToday(day === 'yesterday' ? yesterday : today);
  const { notify } = useToast();
  const fullScreen = useGeekDialogFullScreen();
  // Add and edit are one dialog: a name and when, with the rest under More details (L16).
  const [adding, setAdding] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [lookupDown, setLookupDown] = useState(false);
  // The name a suggestion filled in: no point searching for it again.
  const pickedRef = useRef('');
  // "More details" in the dialog: strength, type, what it is for.
  const [moreOpen, setMoreOpen] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  // One write at a time: 'save' | 'update' | the id being removed.
  const [busy, setBusy] = useState(null);
  const [formError, setFormError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [details, setDetails] = useState(null);
  const [selectedStrength, setSelectedStrength] = useState(null);
  const [myMeds, setMyMeds] = useState([]);
  const [editingMed, setEditingMed] = useState(null);

  const [displayName, setDisplayName] = useState('');
  const [timesOfDay, setTimesOfDay] = useState([]);
  const [userTags, setUserTags] = useState([]);
  const [newTag, setNewTag] = useState('');
  const [medType, setMedType] = useState('rx');

  const nameInputRef = useRef(null);

  // Refill tracking (days supply, days left, run-out, the low-supply border)
  // was removed on 2026-09-27. Chef: "just too complicated to keep updated and
  // the mail order places do it automatically anyway." The stored
  // supply_start_date / days_supply fields are left alone: saves omit them,
  // and the backend keeps what's there.
  const buildExportText = () => {
    const lines = [];
    lines.push('Medications and supplements');
    lines.push(`Made: ${shortDay(localDateString(), undefined, { withYear: true })}`);
    lines.push('');
    MED_GROUPS.forEach(group => {
      const slotMeds = (myMeds || []).filter(group.match).sort(byTypeThenName);
      if (slotMeds.length === 0) return;
      lines.push(`${(SLOT_WORD[group.key] || group.label).toUpperCase()}`);
      slotMeds.forEach(m => {
        const type = (m.med_type || 'rx').toUpperCase();
        const strength = m.strength ? ` ${m.strength}` : '';
        const tags = (m.user_indications || []).join(', ');
        lines.push(`- ${m.display_name}${strength} [${type}]${tags ? ` | What it’s for: ${tags}` : ''}`);
      });
      lines.push('');
    });
    return lines.join('\n');
  };

  // "Copy text" says whether it worked: it used to do nothing visible either
  // way, so a failed copy (no clipboard permission) looked like success.
  const handleCopyExport = async () => {
    const text = buildExportText();
    try {
      if (!navigator.clipboard?.writeText) throw new Error('No clipboard');
      await navigator.clipboard.writeText(text);
      notify('Copied. Paste it into a message or a note.', { tone: 'success' });
    } catch (_) {
      notify('Couldn’t copy. Try Download PDF instead.', { tone: 'error' });
    }
  };

  const handleDownloadPdf = async () => {
    // jspdf is ~590 kB minified with its optional canvg/dompurify tail and is
    // reachable only from this button; a module-scope import put it on the
    // /medications route load. (html2canvas used to be imported here too and
    // was never called — it went with the static import.)
    const { default: jsPDF } = await import('jspdf');
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const page = { w: 612, h: 792 };
    const margin = 40;
    let y = margin;

    const bySlot = MED_GROUPS.map(group => ({
      slot: SLOT_WORD[group.key] || group.label,
      meds: (myMeds || []).filter(group.match).sort(byTypeThenName),
    })).filter(s => s.meds.length > 0);

    // Header
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('Medications and supplements', margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(`Made: ${shortDay(localDateString(), undefined, { withYear: true })}`, margin, y + 16);
    y += 36;

    // Legend
    const legend = [
      { label: 'RX = Prescription', color: PRINT.text.primary },
      { label: 'OTC = Over-the-counter', color: PRINT.text.primary },
      { label: 'SUPPLEMENT', color: PRINT.text.primary },
    ];
    legend.forEach((l, i) => {
      doc.setFontSize(10);
      doc.text(l.label, margin + i * 170, y);
    });
    y += 16;

    const drawSectionHeader = (title) => {
      // Gray band with section title
      doc.setFillColor(PRINT.track);
      doc.rect(margin, y, page.w - margin * 2, 22, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text(title.toUpperCase(), margin + 8, y + 15);
      y += 26;
    };

    const columns = [
      { key: 'name', title: 'Name', width: 240 },
      { key: 'type', title: 'Type', width: 80 },
      { key: 'ind', title: 'What it’s for', width: 210 },
    ];

    const drawTableHeader = () => {
      doc.setFillColor(PRINT.divider);
      doc.rect(margin, y, page.w - margin * 2, 22, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      let x = margin + 8;
      columns.forEach(col => {
        doc.text(col.title, x, y + 14);
        x += col.width;
      });
      y += 26;
    };

    const ensureRoom = (needed = 26) => {
      if (y + needed > page.h - margin) {
        doc.addPage();
        y = margin;
      }
    };

    const drawRow = (row, idx) => {
      const rowHeight = 18 * Math.max(
        1,
        ...columns.map(col => doc.splitTextToSize(row[col.key] || '', col.width - 8).length)
      );
      ensureRoom(rowHeight + 6);
      // alternate row fill
      if (idx % 2 === 0) {
        doc.setFillColor(PRINT.background.default);
        doc.rect(margin, y - 4, page.w - margin * 2, rowHeight + 8, 'F');
      }
      let x = margin + 8;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      columns.forEach(col => {
        const text = doc.splitTextToSize(row[col.key] || '', col.width - 8);
        doc.text(text, x, y);
        x += col.width;
      });
      y += rowHeight + 6;
    };

    bySlot.forEach(section => {
      ensureRoom(60);
      drawSectionHeader(section.slot);
      drawTableHeader();
      const rows = section.meds.map(m => ({
        name: m.display_name || '',
        type: (m.med_type || 'rx').toUpperCase(),
        ind: (m.user_indications || []).join(', '),
      }));
      rows.forEach((r, idx) => drawRow(r, idx));
      y += 6;
    });

    // Footer page numbers
    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(9);
      doc.text(`Page ${i} of ${pageCount}`, page.w - margin - 80, page.h - margin / 2);
    }

    doc.save(`medications_${localDateString()}.pdf`);
  };

  const loadMeds = useCallback(() => {
    setListLoading(true);
    // medsService already unwraps the transport envelope — `list()` resolves to
    // the medication array itself, not `{ data: [...] }`. Reading `.data` off it
    // here (as this page used to) silently produced an empty list on every load.
    // A failed load says so; it used to read "No medications yet".
    return medsService.list()
      .then((r) => { setMyMeds(Array.isArray(r) ? r : []); setLoadError(null); })
      .catch((err) => setLoadError(errorMessage(err, 'Check your connection and try again.')))
      .finally(() => setListLoading(false));
  }, []);

  useEffect(() => { loadMeds(); }, [loadMeds]);

  // The list changed: this page's checklist and Home's both reload.
  const changed = () => announceMedsChanged();

  const selectCandidate = async (c) => {
    setFormError(null);
    setSelected(c);
    setDisplayName(tidyDrugName(c?.name));
    try {
      const d = await medsService.getDetails(c.rxcui);
      // `getDetails()` resolves to { ingredient, strengths, atcClasses, epcClasses, suggested }.
      setDetails(d || { strengths: [], suggested: [] });
      setUserTags(d?.suggested || []);
      if ((d?.strengths || []).length || (d?.suggested || []).length) setMoreOpen(true);
    } catch (_) {
      setDetails({ strengths: [], suggested: [] });
    }
    setSelectedStrength(null);
    setEditingMed(null);
  };

  const buildPayload = () => ({
    display_name: displayName || selected?.name || '',
    is_supplement: false,
    med_type: medType,
    rxcui: (selected?.rxcui || editingMed?.rxcui) || null,
    ingredient_name: details?.ingredient?.name || editingMed?.ingredient_name || null,
    strength: selectedStrength?.name || editingMed?.strength || null,
    times_of_day: timesOfDay,
    suggested_indications: details?.suggested || editingMed?.suggested_indications || [],
    user_indications: userTags,
  });

  const saveMedication = async () => {
    if (busy) return;
    const payload = buildPayload();
    setBusy('save');
    setFormError(null);
    try {
      // `save()` resolves to the saved medication itself, not `{ data: med }`.
      // Gateway shape: `id`, not `_id` — `fitnessMedications`/`addFitnessMedication`
      // never carry `_id`, so this dedupe always matched `undefined === undefined`
      // and dropped every existing medication from the list on each add.
      const saved = await medsService.save(payload);
      if (!saved) throw new Error('No medication came back');
      const savedId = saved.id ?? saved._id;
      setMyMeds((prev) => [saved, ...prev.filter(m => (m.id ?? m._id) !== savedId)]);
      // A clean form for the next one: the last medicine's times used to
      // carry over into it.
      cancelEdit();
      changed();
    } catch (err) {
      setFormError(errorMessage(err, 'Couldn’t save that medication. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const updateMedication = async () => {
    if (!editingMed || busy) return;
    const payload = buildPayload();
    const editingId = editingMed.id ?? editingMed._id;
    setBusy('update');
    setFormError(null);
    try {
      const saved = await medsService.update(editingId, payload);
      if (!saved) throw new Error('No medication came back');
      setMyMeds(prev => prev.map(m => ((m.id ?? m._id) === editingId ? saved : m)));
      cancelEdit();
      changed();
    } catch (err) {
      setFormError(errorMessage(err, 'Couldn’t save your changes. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const cancelEdit = () => {
    setFormError(null);
    setSelected(null);
    setEditingMed(null);
    setDisplayName('');
    setTimesOfDay([]);
    setUserTags([]);
    setSelectedStrength(null);
    setDetails(null);
    setMedType('rx');
    setAdding(false);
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

  // Once a day is no times at all; see TIME_CHOICES.
  const toggleTime = (slot) => {
    setTimesOfDay((prev) => (prev.includes(slot) ? prev.filter((t) => t !== slot) : [...prev, slot]));
  };

  const startEdit = async (m) => {
    setFormError(null);
    setEditingMed(m);
    setSelected(null);
    setDisplayName(m.display_name || '');
    setTimesOfDay(m.times_of_day || []);
    setUserTags(m.user_indications || []);
    setMedType(m.med_type || 'rx');
    setSelectedStrength(null);
    // Open the details when there is something in them to see.
    setMoreOpen((m.user_indications || []).length > 0 || (m.med_type || 'rx') !== 'rx');
    if (m.rxcui) {
      try {
        const d = await medsService.getDetails(m.rxcui);
        setDetails(d || { strengths: [], suggested: [] });
        const found = (d?.strengths || []).find(s => s.name === m.strength);
        if (found) setSelectedStrength(found);
      } catch (_) {
        setDetails({ strengths: [], suggested: [] });
      }
    } else {
      setDetails({ strengths: [], suggested: [] });
    }
  };

  // Undo re-creates the removed medicine from the row's own fields — the same
  // grammar as removing a food ("Removed … · Undo"). It comes back as a new
  // medication; today's ticks for the old one don't follow it.
  const restoreMed = async (med) => {
    try {
      const saved = await medsService.save(medInputFrom(med));
      if (!saved) throw new Error('No medication came back');
      setMyMeds((prev) => [saved, ...prev]);
      changed();
      notify('Undone ✓', { tone: 'success' });
    } catch (err) {
      notify(errorMessage(err, 'Couldn’t undo — try again'), { tone: 'error' });
    }
  };

  const removeMed = async (med) => {
    if (busy) return;
    const medId = med.id ?? med._id;
    setBusy(medId);
    try {
      // Throws on a `false` answer: nothing was removed, so nothing is said to be.
      await medsService.remove(medId);
      setMyMeds(prev => prev.filter(m => (m.id ?? m._id) !== medId));
      changed();
      notify(`Removed ${med.display_name || 'that medication'}`, {
        tone: 'info',
        action: (
          <Button size="small" sx={{ color: 'inherit', fontWeight: 700 }} onClick={() => restoreMed(med)}>
            Undo
          </Button>
        ),
      });
    } catch (err) {
      notify(errorMessage(err, 'Couldn’t remove that. Try again.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  // The med type, in words. It shows as a quiet info tag (visual review B5);
  // the blue/green/orange Material tints it used to carry meant nothing
  // here and glared at night.
  const getMedTypeColor = (type) => {
    switch(type) {
      case 'rx': return { label: 'Prescription' };
      case 'otc': return { label: 'Over the counter' };
      case 'supplement': return { label: 'Supplement' };
      default: return { label: 'Other' };
    }
  };

  const dialogOpen = Boolean(adding || editingMed);
  const strengths = Array.isArray(details?.strengths) ? details.strengths : [];

  const commitTag = () => {
    const t = newTag.trim();
    if (t && !userTags.includes(t)) setUserTags([...userTags, t]);
    setNewTag('');
  };

  return (
    <Page>
      {/* No intro sentence: the title, the ticks and "Add a medication" say
          what the page is for, and the first ticks are higher on a phone. */}
      {doses.total > 0 && (
        // The page's main panel: today's doses as big tick rows, in the
        // same card and title size as every other card.
        <Surface>
          {/* Today or yesterday (L23). The checklist's own heading names the
              day too, so which one she's ticking is said in words. */}
          <ToggleButtonGroup
            exclusive
            value={day}
            onChange={(e, v) => { if (v) setDay(v); }}
            aria-label="Which day to tick"
            sx={{ mb: 4 }}
          >
            <ToggleButton value="today">Today</ToggleButton>
            <ToggleButton value="yesterday">Yesterday</ToggleButton>
          </ToggleButtonGroup>
          {day === 'yesterday' && (
            <Typography sx={{ color: 'text.secondary', fontSize: '0.9375rem', mb: 3 }}>
              Showing yesterday, {shortDay(yesterday, today)}. Ticks here are saved for yesterday.
            </Typography>
          )}
          <MedsChecklist
            title={day === 'yesterday' ? 'Yesterday’s doses' : 'Today’s doses'}
            items={doses.items}
            taken={doses.taken}
            total={doses.total}
            onToggle={doses.toggle}
            saving={doses.saving}
            error={doses.error}
            unknown={doses.ticksUnknown}
            ticksError={doses.ticksError}
            onRetry={doses.reload}
          />
        </Surface>
      )}

      {/* One big Add, then one dialog (L16). The page's one filled button:
          full width on a phone, its own width from md. */}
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

      {/* Medications List */}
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
            copy="Add the ones you take, and you can tick them off each day."
            action={(
              <Button variant="contained" size="large" startIcon={<AddIcon />} onClick={startAdd} sx={{ minHeight: 56, width: { xs: '100%', md: 'auto' } }}>
                Add a medication
              </Button>
            )}
          />
        </Box>
      ) : (
      <LabelPanel title="Your medications, by time of day" titleComponent="h3">
        <Stack spacing={5} sx={{ pt: 1 }}>
          {/* Groups are named in the form's words; empty ones are skipped. */}
          {MED_GROUPS.filter(g => myMeds.some(g.match)).map(({ key: slot, label, match }) => (
            <Box key={slot}>
              <Typography component="h4" sx={{ fontWeight: 600, fontSize: '0.8125rem', letterSpacing: '0.02em', color: 'text.secondary', lineHeight: 1.2, pb: 1.5, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
                {SLOT_WORD[slot] || label}
              </Typography>
              <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {myMeds
                  .filter(match)
                  .sort(byTypeThenName)
                  .map((m, index) => {
                    const typeInfo = getMedTypeColor(m.med_type);

                    // The whole row is one button that opens the dialog, like a
                    // food row and a weight row; Remove is inside the dialog,
                    // not a bin icon a thumb's width from Edit (overnight
                    // 2026-11-29).
                    return (
                      <ListRow component="li" key={m.id ?? m._id} first={index === 0} sx={{ py: 0 }}>
                        <ButtonBase
                          onClick={() => startEdit(m)}
                          aria-label={`Edit ${m.display_name}`}
                          data-testid="med-row"
                          sx={{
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
                          }}
                        >
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 700, fontSize: '1rem' }}>
                            {m.display_name}
                          </Typography>

                          {m.strength && (
                            <Typography sx={{ fontFamily: 'inherit', fontSize: '0.8125rem', color: 'text.secondary' }}>
                              {m.strength}
                            </Typography>
                          )}

                          {(m.user_indications||[]).length > 0 && (
                            <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary', display: 'block' }}>
                              {(m.user_indications||[]).join(', ')}
                            </Typography>
                          )}

                          {/* The type stays, as a small quiet line. */}
                          <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary', mt: 0.25 }}>
                            {typeInfo.label}
                          </Typography>
                        </Box>

                        <ChevronIcon aria-hidden sx={{ color: 'text.secondary', flexShrink: 0 }} />
                        </ButtonBase>
                      </ListRow>
                    );
                  })}
              </Box>
            </Box>
          ))}
        </Stack>
      </LabelPanel>
      )}

      {/* Export: under the list, and only once there is a list (L16).
          `size="small"` renders under the 44px tap floor the mobile harness
          enforces, so minHeight only — the compact look is unchanged. */}
      {myMeds.length > 0 && (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', '& .MuiButton-root': { minHeight: 44, minWidth: 44 } }}>
        <Typography sx={{ width: '100%', fontSize: '0.9375rem', color: 'text.secondary' }}>For your doctor</Typography>
        {/* Two ways, not three: a PDF to print or send, and the same list as
            text to paste into a message. (A .txt download was the text again.) */}
        <Button size="small" variant="outlined" onClick={handleDownloadPdf}>Download PDF</Button>
        <Button size="small" variant="outlined" onClick={handleCopyExport}>Copy text</Button>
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
            <Typography component="label" htmlFor="simple-med-name" sx={{ display: 'block', fontSize: '1.125rem', fontWeight: 700, mb: 1 }}>
              What&rsquo;s it called?
            </Typography>
            <TextField
              id="simple-med-name"
              inputRef={nameInputRef}
              fullWidth
              autoComplete="off"
              placeholder="For example, Vitamin D"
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
            <Typography id="simple-med-when" sx={{ fontSize: '1.125rem', fontWeight: 700, mb: 1 }}>
              When do you take it?
            </Typography>
            <Box
              role="group"
              aria-labelledby="simple-med-when"
              sx={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 2,
                '& .MuiToggleButton-root': {
                  minHeight: 56,
                  textTransform: 'none',
                  fontSize: '1.0625rem',
                  // Rounded, hairline edge; chosen = the soft blue wash with a
                  // blue edge, so only Save is a filled button in this dialog.
                  borderRadius: '12px',
                  border: (t) => `1px solid ${t.palette.divider}`,
                  // Not chosen is quiet in both modes, so chosen stands out.
                  color: 'text.secondary',
                  fontWeight: 600,
                  '&.Mui-selected, &.Mui-selected:hover': {
                    fontWeight: 700,
                    bgcolor: (t) => tonalColors(t).bg,
                    color: (t) => tonalColors(t).ink,
                    borderColor: 'primary.main',
                  },
                },
              }}
            >
              {TIME_CHOICES.map(({ value, label }) => (
                <ToggleButton
                  key={value}
                  value={value}
                  selected={timesOfDay.includes(value)}
                  onChange={() => toggleTime(value)}
                  color="primary"
                >
                  {label}
                </ToggleButton>
              ))}
            </Box>
            {/* No time chosen is "once a day, any time": said in words, not
                as a fifth button that looked like a second Save. */}
            <Typography data-testid="med-when-hint" sx={{ mt: 2, fontSize: '0.9375rem', color: 'text.secondary' }}>
              {timesOfDay.length === 0
                ? 'No set time? Leave these off and it’s once a day.'
                : `You’ll tick it ${timesOfDay.length === 1 ? 'once' : `${timesOfDay.length} times`} a day.`}
            </Typography>
          </Box>

          {/* Everything the old full editor held, off the way until wanted. */}
          <Box>
            <Button
              onClick={() => setMoreOpen((o) => !o)}
              aria-expanded={moreOpen}
              aria-controls="med-more-details"
              endIcon={<ExpandMoreIcon sx={{ transform: moreOpen ? 'rotate(180deg)' : 'none' }} />}
              sx={{ minHeight: 44, px: 0, fontWeight: 700, textTransform: 'none', fontSize: '1rem' }}
            >
              More details
            </Button>
            <Collapse in={moreOpen} unmountOnExit>
              <Stack id="med-more-details" spacing={4} sx={{ mt: 2 }}>
                {strengths.length > 0 && (
                  <FormControl fullWidth>
                    <InputLabel id="strength-label">Strength</InputLabel>
                    <Select
                      labelId="strength-label"
                      label="Strength"
                      value={selectedStrength ? selectedStrength.rxcui : ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedStrength(strengths.find(s => s.rxcui === val) || null);
                      }}
                    >
                      {strengths.map(s => (
                        <MenuItem key={s.rxcui} value={s.rxcui}>{s.name}</MenuItem>
                      ))}
                    </Select>
                    {editingMed?.strength && !selectedStrength && (
                      <Typography sx={{ color: 'text.secondary', fontSize: '0.8125rem', mt: 0.5 }}>
                        Now saved as {editingMed.strength}. Pick one to change it.
                      </Typography>
                    )}
                  </FormControl>
                )}
                <FormControl fullWidth>
                  <InputLabel id="type-label">Type</InputLabel>
                  <Select labelId="type-label" label="Type" value={medType} onChange={(e) => setMedType(e.target.value)}>
                    <MenuItem value="rx">Prescription</MenuItem>
                    <MenuItem value="otc">Over the counter</MenuItem>
                    <MenuItem value="supplement">Supplement</MenuItem>
                  </Select>
                </FormControl>

                {((details?.suggested?.length || 0) > 0) && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">Suggestions for what it&rsquo;s for (tap to keep or drop)</Typography>
                    <SuggestionChips suggestions={details.suggested} userTags={userTags} onChange={setUserTags} />
                  </Box>
                )}

                <Box>
                  <Typography variant="caption" color="text.secondary">What it&rsquo;s for</Typography>
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                    {(userTags || []).map(tag => (
                      <Chip
                        key={tag}
                        label={tag}
                        onDelete={() => setUserTags((prev) => prev.filter(t => t !== tag))}
                        sx={{ height: 44 }}
                      />
                    ))}
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
                    <TextField
                      size="small"
                      fullWidth
                      label="Add what it’s for"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitTag(); } }}
                    />
                    <Button variant="outlined" onClick={commitTag} sx={{ minHeight: 44 }}>Add</Button>
                  </Stack>
                </Box>
              </Stack>
            </Collapse>
          </Box>

          {formError && <Alert severity="error">{formError}</Alert>}

          {/* Remove lives here, last, as a quiet text button: the list rows
              are one button each. The toast that follows has Undo. */}
          {editingMed && (
            <Box sx={{ borderTop: (t) => `1px solid ${t.palette.divider}`, pt: 2 }}>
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
            </Box>
          )}
        </Stack>
      </PremiumDialog>
    </Page>
  );
}
