import React, { useEffect, useRef, useState } from 'react';
import { userService } from '../../services/userService.js';
import {
  Alert,
  Box,
  Typography,
  Grid,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Button
} from '@mui/material';
import {
  PictureAsPdf as PdfIcon,
  TableChart as CsvIcon,
  Favorite as HeartIcon
} from '@mui/icons-material';
import BPChartNivo from './BPChartNivo.jsx';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import { BP_STAGES, categorizeBP, bpToneColor } from '../../utils/bpUtils.js';
import { bpStageWords } from '../../utils/plainWords.js';
import { patientDetails, patientName } from '../../utils/patient.js';
import { bpReadingsCsv, saveTextFile } from '../../utils/exportCsv.js';
import { bpAverage, MIN_AVERAGE_DAYS, readingsWord } from './bpStats.js';
import { localDateString, toUtcMidnight, utcDateString } from '@geeksuite/utils';
import { dayRange, shortDay } from '../../utils/dates.js';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../../theme/theme';

// The report node is the html2canvas source and stays white; render its contents
// with a light theme so text/dividers stay readable when the app is in dark mode.
const lightReportTheme = createAppTheme('light');
// The report prints on white whatever the app's mode, so it reads the light
// set: ink on white for the header (it is a printout, not a screen), the
// divider grey for rules. The face is the theme's, corners are softly rounded.
const REPORT_INK = lightReportTheme.palette.text.primary;
const REPORT_RULE = lightReportTheme.palette.divider;
const REPORT_PANEL = lightReportTheme.palette.background.default;

/** The AHA bands this app grades by (bpUtils `categorizeBP`), mildest first. */
const LEGEND = [
  { stage: BP_STAGES.NORMAL, color: bpToneColor('success'), range: 'under 120 and under 80' },
  { stage: BP_STAGES.ELEVATED, color: bpToneColor('warning'), range: '120–129 and under 80' },
  { stage: BP_STAGES.STAGE_1, color: bpToneColor('tomato'), range: '130–139 or 80–89' },
  { stage: BP_STAGES.STAGE_2, color: bpToneColor('error'), range: '140 or more, or 90 or more' },
  { stage: BP_STAGES.CRISIS, color: bpToneColor('error'), range: 'over 180, or over 120' },
];

const BPReport = ({ bpLogs, onClose }) => {
  const [me, setMe] = useState(null);
  // Making the PDF takes seconds on a phone and can fail (the two libraries
  // behind it are fetched on the tap). It used to do both without a word: a
  // second tap made a second PDF, and a failure was only a console line.
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState('');
  useEffect(() => {
    let live = true;
    userService.getProfile()
      .then((user) => { if (live) setMe(user || null); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  const name = patientName(me);
  const details = patientDetails(me?.profile || me);
  const reportRef = useRef(null);

  // Calculate statistics
  const stats = React.useMemo(() => {
    if (!bpLogs || bpLogs.length === 0) return null;

    const sortedLogs = [...bpLogs].sort((a, b) => new Date(a.log_date) - new Date(b.log_date));
    const totalReadings = sortedLogs.length;

    // Group by week
    const weeklyData = [];
    const weekMap = new Map();

    sortedLogs.forEach(log => {
      // `log_date` is a calendar date at UTC midnight. Reading its weekday with
      // the LOCAL accessors (`getDay`/`getDate`/`setHours`) gave the previous
      // day's weekday for every reader west of UTC, so a Sunday reading was
      // bucketed into the week before. Stay in UTC end to end.
      const date = toUtcMidnight(log.log_date);
      const weekStart = new Date(date.getTime());
      weekStart.setUTCDate(date.getUTCDate() - date.getUTCDay());

      const weekKey = utcDateString(weekStart);

      if (!weekMap.has(weekKey)) {
        const weekEnd = new Date(weekStart.getTime());
        weekEnd.setUTCDate(weekStart.getUTCDate() + 6);
        weekMap.set(weekKey, {
          weekStart,
          weekEnd,
          readings: [],
          systolicRange: { min: Infinity, max: -Infinity },
          diastolicRange: { min: Infinity, max: -Infinity }
        });
      }

      const week = weekMap.get(weekKey);
      week.readings.push(log);
      week.systolicRange.min = Math.min(week.systolicRange.min, log.systolic);
      week.systolicRange.max = Math.max(week.systolicRange.max, log.systolic);
      week.diastolicRange.min = Math.min(week.diastolicRange.min, log.diastolic);
      week.diastolicRange.max = Math.max(week.diastolicRange.max, log.diastolic);
    });

    // Convert to array and calculate categories
    weeklyData.push(...Array.from(weekMap.values()).map(week => {
      const avgSystolic = week.readings.reduce((sum, r) => sum + r.systolic, 0) / week.readings.length;
      const avgDiastolic = week.readings.reduce((sum, r) => sum + r.diastolic, 0) / week.readings.length;
      const category = categorizeBP(avgSystolic, avgDiastolic);

      return {
        ...week,
        count: week.readings.length,
        category
      };
    }));

    // Sort by week start date (newest first)
    weeklyData.sort((a, b) => b.weekStart - a.weekStart);

    // Calculate category counts. Keep each stage's color alongside its count —
    // that's the only way the summary render below can color a count by ITS
    // OWN stage instead of reaching for a hardcoded categorizeBP(120, 80).
    const categoryCounts = {};
    sortedLogs.forEach(log => {
      const category = categorizeBP(log.systolic, log.diastolic);
      if (!categoryCounts[category.stage]) {
        categoryCounts[category.stage] = { count: 0, color: category.color };
      }
      categoryCounts[category.stage].count++;
    });

    return {
      totalReadings,
      average: bpAverage(sortedLogs),
      weeklyData,
      categoryCounts,
      dateRange: {
        // Plain YYYY-MM-DD read in UTC — these are printed verbatim in the
        // report header, where a raw ISO instant
        // ("2026-09-05T00:00:00.000Z") was both ugly and a day out.
        start: utcDateString(sortedLogs[0].log_date),
        end: utcDateString(sortedLogs[sortedLogs.length - 1].log_date)
      }
    };
  }, [bpLogs]);

  // Both boundaries are UTC-midnight calendar dates — take the calendar day
  // with `utcDateString`, then say it the app's way: "Mar 1–7".
  // A span inside one past year says the year once ("Mar 1–7, 2026").
  const spanWords = (start, end, { withYear = false } = {}) => {
    const year = start.slice(0, 4);
    if (end.slice(0, 4) !== year) return dayRange(start, end);
    const words = dayRange(start, end, start);
    return withYear || year !== localDateString().slice(0, 4) ? `${words}, ${year}` : words;
  };
  const formatWeekRange = (start, end) => spanWords(utcDateString(start), utcDateString(end));
  // The report's own period carries its year: it's a page handed to a doctor.
  const period = stats ? spanWords(stats.dateRange.start, stats.dateRange.end, { withYear: true }) : '';
  const madeOn = shortDay(localDateString(), undefined, { withYear: true });

  const exportToPDF = async () => {
    if (!reportRef.current || pdfBusy) return;

    setPdfBusy(true);
    setPdfError('');
    try {
      // jspdf + html2canvas are ~590 kB minified between them and are only
      // reachable from this one button. Importing them at module scope put
      // that chunk on the /blood-pressure route load for everyone; importing
      // them here puts it on the click.
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
        import('html2canvas'),
        import('jspdf'),
      ]);

      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff'
      });

      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('p', 'mm', 'a4');
      const imgWidth = 210;
      const pageHeight = 295;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      let heightLeft = imgHeight;
      let position = 0;

      pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;

      while (heightLeft >= 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }

      pdf.save(`blood-pressure-report-${localDateString()}.pdf`);
    } catch (error) {
      console.error('Error generating PDF:', error);
      setPdfError('Couldn’t make the PDF. Check your connection and try again.');
    } finally {
      setPdfBusy(false);
    }
  };

  // The readings themselves. This file used to hold weekly ranges under the
  // name "readings".
  const exportToCSV = () => {
    saveTextFile(bpReadingsCsv(bpLogs), `blood-pressure-readings-${localDateString()}.csv`);
  };

  if (!stats) {
    return (
      <PremiumDialog
        open={true}
        onClose={onClose}
        title="Blood pressure report"
        maxWidth="md"
        secondaryAction={<Button onClick={onClose}>Close</Button>}
      >
        <Typography>No readings in this range yet.</Typography>
      </PremiumDialog>
    );
  }

  return (
    <PremiumDialog
      open={true}
      onClose={onClose}
      title="Blood pressure report"
      icon={HeartIcon}
      maxWidth="lg"
      contentSx={{ px: { xs: 1.5, sm: 2 }, py: 2 }}
      primaryAction={
        <Button
          onClick={exportToPDF}
          variant="contained"
          startIcon={<PdfIcon />}
          disabled={pdfBusy}
        >
          {pdfBusy ? 'Making the PDF…' : 'Save as PDF'}
        </Button>
      }
      secondaryAction={<Button onClick={onClose}>Close</Button>}
    >
        {/* Export row — outside `reportRef`, so it never lands in the capture. */}
        {pdfError && (
          <Alert severity="error" role="alert" sx={{ mb: 4 }}>
            {pdfError}
          </Alert>
        )}
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 4 }}>
          <Button
            onClick={exportToCSV}
            variant="tonal"
            startIcon={<CsvIcon />}
            sx={{ minHeight: 44 }}
          >
            Save every reading as a spreadsheet
          </Button>
        </Box>
        <ThemeProvider theme={lightReportTheme}>
        <Box ref={reportRef} sx={{
          p: 3,
          backgroundColor: '#ffffff',
          minHeight: 'auto',
          height: 'auto',
          overflow: 'visible'
        }}>
          {/* Header */}
          <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
            <Box sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 50,
              height: 50,
              borderRadius: '8px',
              bgcolor: REPORT_INK,
              mr: 2
            }}>
              <HeartIcon sx={{ color: 'white', fontSize: 24 }} />
            </Box>
            <Box sx={{ flex: 1 }}>
              <Typography variant="h4" sx={{ fontWeight: 700, color: REPORT_INK }}>
                Blood pressure report
              </Typography>
              <Typography variant="body1" color="text.secondary">
                {period}
              </Typography>
            </Box>
            <Box sx={{ textAlign: 'right' }}>
              {name && (
                <Typography variant="body1" sx={{ fontWeight: 600 }} data-testid="bp-report-patient">
                  {name}
                </Typography>
              )}
              {details && (
                <Typography variant="body2" color="text.secondary">
                  {details}
                </Typography>
              )}
            </Box>
          </Box>

          {/* Disclaimer */}
          <Box sx={{ mb: 2, p: 2, bgcolor: REPORT_PANEL, borderRadius: '8px' }}>
            <Typography variant="body2" color="text.secondary">
              Home readings, typed in by hand. The categories are the American Heart Association’s.
            </Typography>
          </Box>

          {/* Summary */}
          <Box sx={{ mb: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 600, mb: 1 }}>
              Summary
            </Typography>
            {stats.average && (
              <Typography data-testid="bp-report-average" sx={{ mb: 2 }}>
                {stats.average.enough ? (
                  <>
                    Average <Box component="b">{stats.average.systolic}/{stats.average.diastolic}</Box>
                    {`, from ${readingsWord(stats.average.count)}`}
                  </>
                ) : `${readingsWord(stats.average.count)}: too few to average. It takes readings on at least ${MIN_AVERAGE_DAYS} days.`}
              </Typography>
            )}
            <Grid container spacing={2}>
              {Object.entries(stats.categoryCounts).map(([category, data]) => (
                <Grid item xs={6} sm={3} key={category}>
                  <Box sx={{ textAlign: 'center', p: 1 }}>
                    <Typography variant="h4" sx={{
                      fontWeight: 700,
                      color: data.color
                    }}>
                      {data.count}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {bpStageWords(category).label}
                    </Typography>
                  </Box>
                </Grid>
              ))}
            </Grid>
          </Box>

          {/* Blood Pressure Chart */}
          <Box sx={{ mb: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 600, mb: 1 }}>
              Over time
            </Typography>
            <Box sx={{
              height: 200,
              width: '100%',
              border: `1px solid ${REPORT_RULE}`,
              borderRadius: '8px',
              overflow: 'hidden'
            }}>
              <BPChartNivo
                data={bpLogs}
                title=""
              />
            </Box>
          </Box>

          {/* Weekly Data Table */}
          <Box sx={{ mb: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 600, mb: 1 }}>
              Readings by week ({stats.totalReadings} in all)
            </Typography>
            {/* Phones get the same rows as stacked cards — a five-column
                table at 390px is a horizontal scroll nobody performs. */}
            <Box sx={{ display: { xs: 'grid', sm: 'none' }, gap: 1 }}>
              {stats.weeklyData.map((week, index) => (
                <Box
                  key={index}
                  sx={{
                    p: 1.5,
                    border: `1px solid ${REPORT_RULE}`,
                    borderRadius: '8px',
                    backgroundColor: '#ffffff'
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.75 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {formatWeekRange(week.weekStart, week.weekEnd)}
                    </Typography>
                    <Box sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      px: 1.5,
                      py: 0.5,
                      borderRadius: '8px',
                      backgroundColor: week.category.color,
                      color: 'white',
                      fontWeight: 600,
                      fontSize: '0.75rem'
                    }}>
                      {bpStageWords(week.category.stage).label}
                    </Box>
                  </Box>
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25 }}>
                    <Typography variant="body2" color="text.secondary">Systolic</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {week.systolicRange.min}–{week.systolicRange.max}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">Diastolic</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {week.diastolicRange.min}–{week.diastolicRange.max}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">Readings</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{week.count}</Typography>
                  </Box>
                </Box>
              ))}
            </Box>

            <TableContainer component={Paper} sx={{ display: { xs: 'none', sm: 'block' } }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600 }}>Week</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>Systolic range</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>Diastolic range</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>Readings</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>Category</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {stats.weeklyData.map((week, index) => (
                    <TableRow key={index}>
                      <TableCell>
                        {formatWeekRange(week.weekStart, week.weekEnd)}
                      </TableCell>
                      <TableCell>
                        {week.systolicRange.min}–{week.systolicRange.max}
                      </TableCell>
                      <TableCell>
                        {week.diastolicRange.min}–{week.diastolicRange.max}
                      </TableCell>
                      <TableCell>
                        {week.count}
                      </TableCell>
                      <TableCell>
                        <Box sx={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          px: 1.5,
                          py: 0.5,
                          borderRadius: '8px',
                          backgroundColor: week.category.color,
                          color: 'white',
                          fontWeight: 600,
                          fontSize: '0.75rem',
                          minWidth: 60,
                          textAlign: 'center'
                        }}>
                          {bpStageWords(week.category.stage).label}
                        </Box>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>

          {/* Legend */}
          <Box sx={{ mb: 2 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
              Blood pressure categories
            </Typography>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              {LEGEND.map((cat) => (
                <Box key={cat.stage} sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                  border: `1px solid ${cat.color}`,
                  borderRadius: '8px',
                  px: 1,
                  py: 0.5,
                  bgcolor: cat.color + '20'
                }}>
                  <Box sx={{
                    width: 12,
                    height: 12,
                    borderRadius: '4px',
                    bgcolor: cat.color,
                    display: 'inline-block'
                  }} />
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {bpStageWords(cat.stage).label}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    ({cat.range})
                  </Typography>
                </Box>
              ))}
            </Box>
          </Box>

          {/* Footer */}
          <Box sx={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            pt: 2,
            borderTop: `1px solid ${REPORT_RULE}`
          }}>
            <Typography variant="body2" color="text.secondary">
              Made with FitnessGeek on {madeOn}
            </Typography>
          </Box>
        </Box>
        </ThemeProvider>
    </PremiumDialog>
  );
};

export default BPReport;
