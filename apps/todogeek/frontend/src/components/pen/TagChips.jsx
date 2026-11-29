/**
 * TagChips — the pinned tags, one tap to filter Today or Upcoming
 * (DOCS/SIMPLE_PLAN.md § "Filters"). Tags are the only organisation TodoGeek
 * has left. Since 2026-11-29 (UX review §8) the chips are on those two pages
 * only: Done and Search show none and clear a filter left on (typing `#work`
 * in Search is its filter).
 *
 * Chef picks the pins ("Pin tags…" opens the list of every tag he has used,
 * most used first); they are stored per user in `appPreferences.todogeek.
 * pinnedTags` (hooks/usePinnedTags.js), so they follow him between devices.
 * Which pin is ACTIVE is this session's, shared by Today and Upcoming.
 */
import { useState } from 'react';
import { Box, Button, ButtonBase, Checkbox, FormControlLabel } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { GeekSheet } from '@geeksuite/ui';
import { penOf } from '../../theme/pen';
import { normalizeTag } from '@geeksuite/tags';
import usePinnedTags from '../../hooks/usePinnedTags';
import { usePen } from '../../context/PenContext';
import { tagCounts } from '../../utils/penViews';

function Chip({ active, onClick, children, ...rest }) {
  const theme = useTheme();
  const p = penOf(theme);
  return (
    <ButtonBase
      onClick={onClick}
      aria-pressed={active}
      {...rest}
      sx={{
        minHeight: 44,
        px: 3.5,
        flexShrink: 0,
        whiteSpace: 'nowrap',
        borderRadius: '22px',
        fontSize: '0.9375rem',
        fontWeight: active ? 650 : 500,
        color: active ? p.paper : p.grey,
        backgroundColor: active ? p.ink : 'transparent',
        border: `1px solid ${active ? p.ink : p.rule}`,
        '@media (hover: hover)': { '&:hover': { borderColor: p.ink, color: active ? p.paper : p.ink } },
        '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: 2 },
      }}
    >
      {children}
    </ButtonBase>
  );
}

/**
 * `end`: a control that sits at the right end of the row, outside its scroll
 * (Today's phone "Reorder", which used to cost a 48px line of its own — UX
 * review 2026-11-18 #1).
 */
export default function TagChips({ end = null }) {
  const { tagFilter, setTagFilter, corpus } = usePen();
  const { pinned, toggle } = usePinnedTags();
  const [picking, setPicking] = useState(false);
  const all = tagCounts(corpus);
  // Compared in the suite tag standard: a `geekSuite` filter is the `geek-suite` pin.
  const isOn = (tag) => tagFilter && normalizeTag(tagFilter) === normalizeTag(tag);

  const row = (
    // One scrolling row on a phone (it wrapped to three lines and ate the
    // screen, 3.15); wrapped from `md`.
    <Box
      component="nav"
      aria-label="Filter by tag"
      sx={{
        display: 'flex',
        flexWrap: { xs: 'nowrap', md: 'wrap' },
        overflowX: { xs: 'auto', md: 'visible' },
        // Bleeds to the screen's left edge; with an `end`, the row stops at it.
        ml: { xs: -4, sm: -6, md: 0 },
        mr: end ? 0 : { xs: -4, sm: -6, md: 0 },
        pl: { xs: 4, sm: 6, md: 0 },
        pr: end ? 2 : { xs: 4, sm: 6, md: 0 },
        flex: end ? 1 : undefined,
        minWidth: end ? 0 : undefined,
        gap: 2,
        alignItems: 'center',
        scrollbarWidth: 'none',
        '&::-webkit-scrollbar': { display: 'none' },
      }}
    >
      {pinned.length > 0 && (
        <Chip active={!tagFilter} onClick={() => setTagFilter(null)}>All</Chip>
      )}
      {pinned.map((tag) => (
        <Chip key={tag} active={Boolean(isOn(tag))} onClick={() => setTagFilter(isOn(tag) ? null : tag)}>
          #{tag}
        </Chip>
      ))}
      {tagFilter && !pinned.some((t) => isOn(t)) && (
        <Chip active onClick={() => setTagFilter(null)}>#{tagFilter}</Chip>
      )}
      <ButtonBase
        onClick={() => setPicking(true)}
        sx={{ minHeight: 44, px: 2, flexShrink: 0, whiteSpace: 'nowrap', fontSize: '0.9375rem', color: 'text.secondary', textDecoration: 'underline', textUnderlineOffset: '3px', borderRadius: '4px' }}
      >
        {pinned.length ? 'Pins…' : 'Pin tags…'}
      </ButtonBase>

      <GeekSheet open={picking} onClose={() => setPicking(false)} title="Pinned tags"
        description="Pinned tags sit above every view. One tap filters."
        maxWidth="xs"
        actions={<Button variant="contained" onClick={() => setPicking(false)} sx={{ minHeight: 44 }}>Done</Button>}
      >
        <Box sx={{ display: 'grid', pb: 2 }}>
          {all.length === 0 && <Box sx={{ color: 'text.secondary', py: 2 }}>No tags yet. Add one with #tag when you write a task.</Box>}
          {all.map((tag) => (
            <FormControlLabel
              key={tag}
              control={<Checkbox checked={pinned.includes(normalizeTag(tag))} onChange={() => toggle(tag)} />}
              label={`#${tag}`}
              sx={{ minHeight: 44, m: 0 }}
            />
          ))}
        </Box>
      </GeekSheet>
    </Box>
  );
  if (!end) return row;
  return (
    <Box data-chip-row sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      {row}
      <Box sx={{ flexShrink: 0 }}>{end}</Box>
    </Box>
  );
}
