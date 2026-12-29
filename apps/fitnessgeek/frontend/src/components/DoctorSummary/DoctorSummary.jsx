import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, GlobalStyles, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { ArrowBack as BackIcon, PictureAsPdf as PdfIcon, PrintOutlined as PrintIcon } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { bpService } from '../../services/bpService.js';
import { medsService } from '../../services/medsService.js';
import { userService } from '../../services/userService.js';
import { weightService } from '../../services/weightService.js';
import { useToday } from '../../hooks/useToday.js';
import { createAppTheme } from '../../theme/theme.jsx';
import { saveBlob } from '../../utils/exportCsv.js';
import logger from '../../utils/logger.js';
import { patientDetails, patientName } from '../../utils/patient.js';
import { buildDoctorSummary, localDateStringBefore } from './doctorSummary.js';
import { summaryPdf } from './summaryPdf.js';

// A sheet of paper: dark ink on white whatever the app's mode.
const paper = createAppTheme('light');
const LONGEST = 90;
/** Days before the range whose weigh-ins its first 7-day average includes. */
const AVERAGE_RUN_IN = 7;

const PRINT = {
  '@media print': {
    'html, body': { background: 'white !important' },
    '.not-on-paper, .MuiSnackbar-root': { display: 'none !important' },
  },
};

const rowsOf = (response) => (Array.isArray(response) ? response : response?.data);
/** The list, or null when it could not be read (never an empty one). */
const listOrNull = (request) => request
  .then((response) => { const rows = rowsOf(response); return Array.isArray(rows) ? rows.filter(Boolean) : null; })
  .catch((error) => { logger.error('Doctor summary: a part did not load:', error); return null; });

/** Give the file to the phone's share sheet when it has one, else download it. */
async function shareOrSave(blob, filename) {
  const file = new File([blob], filename, { type: 'application/pdf' });
  const onPhone = window.matchMedia?.('(pointer: coarse)')?.matches;
  if (onPhone && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error?.name === 'AbortError') return; // she closed the sheet
    }
  }
  saveBlob(blob, filename);
}

const Section = ({ heading, lines, note }) => (
  <Box component="section" sx={{ mt: 6, breakInside: 'avoid', '@media print': { mt: 4 } }}>
    <Typography component="h2" sx={{ fontWeight: 700, fontSize: '1.125rem', pb: 1, borderBottom: 1, borderColor: 'text.secondary' }}>
      {heading}
    </Typography>
    {lines.length > 0 && (
      <Box component="dl" sx={{ m: 0 }}>
        {lines.map(([label, value], i) => (
          <Box
            key={`${label}${i}`}
            data-testid="summary-line"
            sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 4, py: 1.5, borderBottom: 1, borderColor: 'divider', '@media print': { py: 0.75 } }}
          >
            <Typography component="dt" sx={{ color: 'text.secondary', fontSize: '0.9375rem' }}>{label}</Typography>
            <Typography component="dd" sx={{ m: 0, fontWeight: 600, fontSize: '0.9375rem', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
    )}
    {note && <Typography sx={{ mt: 1.5, fontSize: '0.8125rem', color: 'text.secondary' }}>{note}</Typography>}
  </Box>
);

/**
 * One page to hand to a doctor: blood pressure, medications and weight over
 * the last 30 or 90 days. It has its own route outside the app's layout, so
 * what prints is what is on screen, less the buttons.
 */
export default function DoctorSummary() {
  const today = useToday();
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [me, setMe] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  // The longest range once; switching between 30 and 90 asks nothing more.
  useEffect(() => {
    let live = true;
    setData(null);
    const from = (extra) => ({ startDate: localDateStringBefore(today, LONGEST - 1 + extra) });
    Promise.all([
      listOrNull(bpService.getBPLogs(from(0))),
      listOrNull(medsService.list()),
      listOrNull(weightService.getWeightLogs(from(AVERAGE_RUN_IN))),
      userService.getProfile().catch(() => null),
    ]).then(([bp, meds, weights, user]) => {
      if (!live) return;
      setMe(user);
      setData({ bp, meds, weights });
    });
    return () => { live = false; };
  }, [today, attempt]);

  const summary = useMemo(() => data && buildDoctorSummary({
    ...data, days, today, name: patientName(me), details: patientDetails(me?.profile || me),
  }), [data, days, today, me]);
  const missing = data && (!data.bp || !data.meds || !data.weights);

  const savePdf = async () => {
    if (busy || !summary) return;
    setBusy(true);
    setProblem('');
    try {
      const doc = await summaryPdf(summary);
      await shareOrSave(doc.output('blob'), `health-summary-${today}.pdf`);
    } catch (error) {
      logger.error('Doctor summary PDF failed:', error);
      setProblem('Couldn’t make the PDF. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box
      component="main"
      sx={{
        maxWidth: 760, mx: 'auto', px: { xs: 4, sm: 6 },
        pt: 'calc(8px + env(safe-area-inset-top))', pb: 'calc(32px + env(safe-area-inset-bottom))',
        '@media print': { maxWidth: 'none', p: 0 },
      }}
    >
      <GlobalStyles styles={PRINT} />
      <Box className="not-on-paper" sx={{ display: 'flex', flexDirection: 'column', gap: 3, mb: 4 }}>
        <Button component={RouterLink} to="/blood-pressure" startIcon={<BackIcon />} sx={{ minHeight: 44, alignSelf: 'flex-start' }}>
          Blood pressure
        </Button>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 3, alignItems: 'center' }}>
          <ToggleButtonGroup
            exclusive
            value={days}
            onChange={(_e, value) => { if (value) setDays(value); }}
            aria-label="How many days"
            sx={{ '& .MuiToggleButton-root': { minHeight: 44, whiteSpace: 'nowrap' } }}
          >
            <ToggleButton value={30}>30 days</ToggleButton>
            <ToggleButton value={90}>90 days</ToggleButton>
          </ToggleButtonGroup>
          <Button variant="contained" startIcon={<PdfIcon />} onClick={savePdf} disabled={busy || !summary} sx={{ minHeight: 44 }}>
            {busy ? 'Making the PDF…' : 'Save or share PDF'}
          </Button>
          <Button startIcon={<PrintIcon />} onClick={() => window.print()} disabled={!summary} sx={{ minHeight: 44 }}>
            Print
          </Button>
        </Box>
        {problem && <Alert severity="error" role="alert">{problem}</Alert>}
        {missing && (
          <Alert
            severity="warning"
            role="alert"
            action={<Button color="inherit" onClick={() => setAttempt((n) => n + 1)} sx={{ minHeight: 44 }}>Try again</Button>}
          >
            Part of this didn’t load. It is marked below.
          </Alert>
        )}
      </Box>

      {!summary ? (
        <Box aria-busy="true" sx={{ display: 'flex', justifyContent: 'center', py: 12 }}><CircularProgress /></Box>
      ) : (
        <ThemeProvider theme={paper}>
          <Box
            component="article"
            data-testid="doctor-summary"
            sx={{
              bgcolor: 'white', color: 'text.primary', p: { xs: 4, sm: 8 }, borderRadius: '16px', border: 1, borderColor: 'divider',
              '@media print': { p: 0, border: 0, borderRadius: 0 },
            }}
          >
            <Typography component="h1" sx={{ fontWeight: 700, fontSize: '1.5rem', lineHeight: 1.2 }}>{summary.title}</Typography>
            {summary.name && <Typography sx={{ mt: 1, fontWeight: 600, fontSize: '1.125rem', overflowWrap: 'anywhere' }}>{summary.name}</Typography>}
            <Typography sx={{ color: 'text.secondary' }}>
              {[summary.details, summary.period].filter(Boolean).join(' · ')}
            </Typography>

            {summary.sections.map((section) => <Section key={section.heading} {...section} />)}

            {summary.readings.length > 0 && (
              <Box component="section" sx={{ mt: 6 }}>
                <Typography component="h2" sx={{ fontWeight: 700, fontSize: '1.125rem', pb: 1, borderBottom: 1, borderColor: 'text.secondary' }}>
                  {`All ${summary.readings.length} readings, newest first`}
                </Typography>
                <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, '@media print': { columnCount: 3, columnGap: '16px' } }}>
                  {summary.readings.map((r, i) => (
                    <Box
                      component="li"
                      key={i}
                      data-testid="summary-reading"
                      sx={{
                        display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 2, py: 1, breakInside: 'avoid',
                        borderBottom: 1, borderColor: 'divider', fontSize: '0.9375rem', fontVariantNumeric: 'tabular-nums',
                        '@media print': { py: 0, border: 0, fontSize: '0.6875rem', lineHeight: 1.35, columnGap: 1 },
                      }}
                    >
                      <Box component="span" sx={{ flex: 1, color: 'text.secondary', whiteSpace: 'nowrap' }}>{r.when}</Box>
                      <Box component="b" sx={{ fontWeight: 600 }}>{r.value}</Box>
                      <Box component="span" sx={{ minWidth: '4.5em', textAlign: 'right', color: 'text.secondary' }}>{r.pulse}</Box>
                      {r.veryHigh && <Box component="b" sx={{ flexBasis: '100%', textAlign: 'right' }}>Very high (crisis)</Box>}
                    </Box>
                  ))}
                </Box>
              </Box>
            )}
            <Typography sx={{ mt: 6, fontSize: '0.8125rem', color: 'text.secondary' }}>{summary.made}</Typography>
          </Box>
        </ThemeProvider>
      )}
    </Box>
  );
}
