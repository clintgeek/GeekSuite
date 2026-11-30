/**
 * Search — every task, open or done, by its words, note or #tag. Open matches
 * first (soonest first), then what is done. The query lives in the URL (?q=),
 * so Back returns to it.
 */
import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box } from '@mui/material';
import { slashFocusProps } from '@geeksuite/ui';
import { usePen } from '../context/PenContext';
import SearchField from '../components/pen/SearchField';
import PenPage, { PenLoadError, PenLoading } from '../components/pen/PenPage';
import usePenRows from '../components/pen/usePenRows';
import { EmptyLine, PageTitle, SectionCaption } from '../components/pen/PenHeadings';
import { searchTasks } from '../utils/penViews';

/** Done matches shown; the rest are said, not hidden silently. */
export const DONE_CAP = 100;

const SearchPage = () => {
  const pen = usePen();
  const [params, setParams] = useSearchParams();
  const query = params.get('q') || '';
  // No tag chips on Search (2026-11-29, §8): typing `#work` is the filter
  // here, and a chip left on from Today no longer hides rows silently.
  const { tagFilter, setTagFilter } = pen;
  useEffect(() => { if (tagFilter) setTagFilter(null); }, [tagFilter, setTagFilter]);
  const results = useMemo(() => searchTasks(pen.corpus, query), [pen.corpus, query]);
  const doneShown = useMemo(() => results.done.slice(0, DONE_CAP), [results]);
  const order = useMemo(() => [...results.open, ...doneShown], [results, doneShown]);
  const { renderRow, sheet } = usePenRows(order);

  return (
    <PenPage pen={pen}>
      <PageTitle>Search</PageTitle>
      <Box sx={{ pb: 4 }}>
        <SearchField
          value={query}
          onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
          onClear={() => setParams({}, { replace: true })}
          placeholder="Words, a note, or #tag"
          autoFocus
          label="Search tasks"
          inputProps={slashFocusProps(40)}
        />
      </Box>

      {pen.loadError && !(pen.corpus?.length) ? <PenLoadError onRetry={pen.refresh} /> : !pen.loaded ? <PenLoading /> : (
        <>
          {!query.trim() && <EmptyLine>Type to search every task, open or done.</EmptyLine>}
          {query.trim() && order.length === 0 && <EmptyLine>Nothing matches “{query.trim()}”.</EmptyLine>}
          {results.open.length > 0 && (
            <Box component="section" aria-labelledby="search-open">
              <SectionCaption id="search-open" aside={`${results.open.length}`}>To do</SectionCaption>
              <Box component="ul" sx={{ m: 0, p: 0 }}>{results.open.map((t) => renderRow(t, { context: 'any' }))}</Box>
            </Box>
          )}
          {results.done.length > 0 && (
            <Box component="section" aria-labelledby="search-done">
              <SectionCaption id="search-done" aside={`${results.done.length}`}>Done</SectionCaption>
              <Box component="ul" sx={{ m: 0, p: 0 }}>{doneShown.map((t) => renderRow(t, { context: 'done' }))}</Box>
              {results.done.length > doneShown.length && (
                <EmptyLine>
                  Showing the newest {doneShown.length} of {results.done.length} done matches. Add a word to narrow it.
                </EmptyLine>
              )}
            </Box>
          )}
        </>
      )}
      {sheet}
    </PenPage>
  );
};

export default SearchPage;
