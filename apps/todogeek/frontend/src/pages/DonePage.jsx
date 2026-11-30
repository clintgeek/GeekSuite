/**
 * Done — what got crossed off, by day, newest first; one tap on a
 * row's square puts it back on the list (with Undo). DOCS/SIMPLE_PLAN.md §
 * "Three views".
 */
import { useEffect, useMemo, useState } from 'react';
import { Box, Button } from '@mui/material';
import { usePen } from '../context/PenContext';
import PenPage, { PenLoadError, PenLoading } from '../components/pen/PenPage';
import usePenRows from '../components/pen/usePenRows';
import { EmptyLine, PageTitle, SectionCaption } from '../components/pen/PenHeadings';
import { dayTitle, doneGroups, limitGroups } from '../utils/penViews';

const PAGE = 60;

const DonePage = () => {
  const pen = usePen();
  const [limit, setLimit] = useState(PAGE);
  // The tag filter belongs to Today and Upcoming (2026-11-29, §8): Done shows
  // everything finished, and leaving those pages clears the filter.
  const { tagFilter, setTagFilter } = pen;
  useEffect(() => { if (tagFilter) setTagFilter(null); }, [tagFilter, setTagFilter]);
  const groups = useMemo(() => doneGroups(pen.corpus), [pen.corpus]);
  const total = groups.reduce((n, g) => n + g.tasks.length, 0);
  const shown = useMemo(() => limitGroups(groups, limit), [groups, limit]);
  const order = useMemo(() => shown.flatMap((g) => g.tasks), [shown]);
  const { renderRow, sheet } = usePenRows(order);

  return (
    <PenPage pen={pen}>
      <PageTitle aside={pen.loaded ? `${total} crossed off` : null}>Done</PageTitle>
      {/* No search box here (UX review 2026-11-29 §7): Search lists finished
          tasks too. No tag chips either (§8): `#work` in Search finds them. */}
      <Box sx={{ pb: 2 }} />

      {pen.loadError && !(pen.corpus?.length) ? <PenLoadError onRetry={pen.refresh} /> : !pen.loaded ? <PenLoading /> : (
        <>
          {total === 0 && <EmptyLine>Nothing crossed off yet.</EmptyLine>}
          {shown.map((g) => (
            <Box key={g.key} component="section" aria-labelledby={`done-${g.key}`}>
              <SectionCaption id={`done-${g.key}`} aside={`${groups.find((x) => x.key === g.key)?.tasks.length ?? g.tasks.length}`}>
                {dayTitle(g.date, pen.now)}
              </SectionCaption>
              <Box component="ul" sx={{ m: 0, p: 0 }}>{g.tasks.map((t) => renderRow(t, { context: 'done' }))}</Box>
            </Box>
          ))}
          {total > limit && (
            <Box sx={{ pt: 5 }}>
              <Button onClick={() => setLimit((l) => l + PAGE)} sx={{ minHeight: 44, color: 'text.primary', textDecoration: 'underline' }}>
                Show {Math.min(PAGE, total - limit)} more
              </Button>
            </Box>
          )}
        </>
      )}
      {sheet}
    </PenPage>
  );
};

export default DonePage;
