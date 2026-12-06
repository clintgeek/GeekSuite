/**
 * Upcoming — a timetable of the next 14 days, then "Later" by month
 * (DOCS/SIMPLE_PLAN.md § "Three views", Identity item 9). Big day numerals in
 * the left column, the day's tasks to the right; a day with nothing on it is
 * not shown at all.
 *
 * On a phone (2026-11-29, UX review §10) the day is a heading line above its
 * rows ("Tomorrow · Mon 30 Nov") instead of a 72px column, which left the
 * words about 60% of the width ("Draft the offsite / agenda"). The big
 * numerals stay on a tablet and a desktop, where there is room.
 *
 * You can add from here too (§11): the same add box as Today — docked on a
 * phone and a portrait tablet, at the top on a desktop. A task typed without
 * a date has none (it goes on Today's list, and the box says so); "friday" or
 * "/fri" puts it on Friday, here.
 */
import { useMemo } from 'react';
import { Box, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { differenceInCalendarDays, format } from 'date-fns';
import { usePen } from '../context/PenContext';
import { penOf } from '../theme/pen';
import TagFilter from '../components/pen/TagFilter';
import AlsoTagged from '../components/pen/AlsoTagged';
import { useTagOptions } from '../context/SuiteTagsContext';
import AddBox from '../components/pen/AddBox';
import AddDock from '../components/pen/AddDock';
import PenPage, { PenLoadError, PenLoading } from '../components/pen/PenPage';
import usePenRows from '../components/pen/usePenRows';
import { EmptyLine, PageTitle, SectionCaption } from '../components/pen/PenHeadings';
import useTodoLayout from '../hooks/useTodoLayout';
import { UPCOMING_DAYS, upcomingGroups } from '../utils/penViews';

const dayName = (date, now) => `${differenceInCalendarDays(date, now) === 1 ? 'Tomorrow, ' : ''}${format(date, 'EEEE d MMMM')}`;

function DayNumeral({ date, now, showMonth, p }) {
  const diff = differenceInCalendarDays(date, now);
  const word = diff === 1 ? 'Tomorrow' : format(date, 'EEE');
  return (
    <Box sx={{ width: 88, flexShrink: 0, pt: 2, pb: 3 }}>
      <Typography component="h2" aria-label={dayName(date, now)} sx={{ m: 0, lineHeight: 1 }}>
        <Box component="span" sx={{ display: 'block', fontSize: '2.75rem', fontWeight: 700, letterSpacing: '-0.05em', color: p.ink }}>
          {format(date, 'd')}
        </Box>
        <Box component="span" sx={{ display: 'block', mt: 1, fontSize: '0.875rem', fontWeight: 600, whiteSpace: 'nowrap', color: diff === 1 ? p.ink : p.grey }}>
          {word}{showMonth ? ` · ${format(date, 'MMM')}` : ''}
        </Box>
      </Typography>
    </Box>
  );
}

/** A phone: the day as one line above its rows — "Tomorrow · Mon 30 Nov", "Thu 3 Dec". */
function DayLine({ date, now, p }) {
  const diff = differenceInCalendarDays(date, now);
  return (
    <Typography
      component="h2"
      aria-label={dayName(date, now)}
      data-day-line
      sx={{ display: 'flex', alignItems: 'baseline', gap: 2, pt: 3, pb: 1, m: 0, fontSize: '0.9375rem', fontWeight: 700, color: p.ink }}
    >
      {diff === 1 && <span>Tomorrow</span>}
      <Box component="span" sx={{ color: diff === 1 ? p.grey : p.ink, fontWeight: diff === 1 ? 600 : 700 }}>
        {format(date, 'EEE d MMM')}
      </Box>
    </Typography>
  );
}

const UpcomingPage = () => {
  const pen = usePen();
  const theme = useTheme();
  const p = penOf(theme);
  const layout = useTodoLayout();
  const tagOptions = useTagOptions();
  const groups = useMemo(() => upcomingGroups(pen.visible, pen.now), [pen.visible, pen.now]);
  const order = useMemo(
    () => [...groups.days.flatMap((d) => d.tasks), ...groups.later.flatMap((m) => m.tasks)],
    [groups],
  );
  const { renderRow, sheet } = usePenRows(order);
  const total = order.length;
  const addBox = (
    <AddBox
      onAdd={pen.add}
      onHelp={() => pen.setHelpOpen?.(true)}
      now={pen.now}
      pendingTag={pen.pendingTag}
      onDismissTag={pen.dismissPendingTag}
      tagOptions={tagOptions}
    />
  );

  return (
    <PenPage pen={pen} dock={layout.docked}>
      <PageTitle aside={pen.loaded ? `${total} coming up` : null}>Upcoming</PageTitle>
      <Box sx={{ pb: 4 }}><TagFilter /><AlsoTagged /></Box>
      {!layout.docked && (
        <Box data-add-sticky sx={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: p.paper, pb: 5, pt: 1, mt: -1 }}>
          {addBox}
        </Box>
      )}

      {pen.loadError && !(pen.corpus?.length) ? <PenLoadError onRetry={pen.refresh} /> : !pen.loaded ? <PenLoading /> : (
        <>
          {groups.days.length === 0 && groups.later.length === 0 && (
            <EmptyLine>Nothing ahead. Add a date to a task with “tomorrow” or “/friday”.</EmptyLine>
          )}
          {groups.days.length > 0 && (
            <Box component="section" aria-label={`Next ${UPCOMING_DAYS} days`} sx={{ borderTop: layout.phone ? 0 : `1px solid ${p.ink}` }}>
              {groups.days.map((day, i) => (layout.phone ? (
                <Box key={day.key} data-upcoming-day sx={{ borderBottom: `1px solid ${p.ink}` }}>
                  <DayLine date={day.date} now={pen.now} p={p} />
                  <Box component="ul" sx={{ m: 0, p: 0, '& > li:last-of-type': { borderBottom: 0 } }}>
                    {day.tasks.map((t) => renderRow(t, { context: 'day' }))}
                  </Box>
                </Box>
              ) : (
                <Box key={day.key} data-upcoming-day sx={{ display: 'flex', borderBottom: `1px solid ${p.ink}` }}>
                  <DayNumeral
                    date={day.date}
                    now={pen.now}
                    // The month is named where it turns: on the first row of a
                    // new month, not on every row of it.
                    showMonth={day.date.getMonth() !== (i ? groups.days[i - 1].date : pen.now).getMonth()}
                    p={p}
                  />
                  <Box component="ul" sx={{ m: 0, p: 0, flex: 1, minWidth: 0, '& > li:last-of-type': { borderBottom: 0 } }}>
                    {day.tasks.map((t) => renderRow(t, { context: 'day' }))}
                  </Box>
                </Box>
              )))}
            </Box>
          )}
          {groups.later.map((month) => (
            <Box key={month.key} component="section" aria-labelledby={`later-${month.key}`}>
              <SectionCaption id={`later-${month.key}`}>
                {groups.later[0].key === month.key ? 'Later · ' : ''}
                {format(month.date, month.date.getFullYear() === pen.now.getFullYear() ? 'MMMM' : 'MMMM yyyy')}
              </SectionCaption>
              <Box component="ul" sx={{ m: 0, p: 0 }}>{month.tasks.map((t) => renderRow(t))}</Box>
            </Box>
          ))}
        </>
      )}
      {layout.docked && <AddDock>{addBox}</AddDock>}
      {sheet}
    </PenPage>
  );
};

export default UpcomingPage;
