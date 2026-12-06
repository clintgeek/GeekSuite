/**
 * TagFilter — filter Today or Upcoming by a tag, or by a tag inside a tag
 * (`#home`, then `#home/garage`). Tags are the only organisation TodoGeek
 * has; this replaced the pinned chips on 2026-12-05 (Chef: the pins were
 * awkward — there is nothing to manage here).
 *
 * One row, scrolling sideways on a phone:
 *   - nothing chosen: the busiest top-level tags, one tap each, then
 *     "All tags…", which opens every tag as a tree;
 *   - a tag chosen: "All", the path to it one chip per level (`#home`,
 *     `/garage` — tap a level to go back up to it), then the tags inside it
 *     to narrow further.
 *
 * A tag covers what is beneath it (`penViews.hasTag`): `#home` shows a task
 * tagged `home/garage`. Counts are open tasks. Which tag is on belongs to
 * this session and is shared by Today and Upcoming; Done and Search show no
 * row and clear it (typing `#work` in Search is its filter).
 */
import { useMemo, useState } from 'react';
import { Box, ButtonBase } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { GeekSheet } from '@geeksuite/ui';
import { normalizeTag, parentTag } from '@geeksuite/tags';
import { penOf } from '../../theme/pen';
import { usePen } from '../../context/PenContext';
import { busiest, findTagNode, tagForest } from '../../utils/penViews';

/** How many top-level tags sit in the row before "All tags…" takes over. */
export const ROW_TAGS = 6;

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

/** One line of the tree in the sheet, and the lines beneath it. */
function TreeRows({ nodes, depth, active, onPick, p }) {
  return nodes.map((node) => {
    const on = node.path === active;
    return (
      <Box key={node.path} component="li" sx={{ listStyle: 'none' }}>
        <ButtonBase
          onClick={() => onPick(node.path)}
          aria-current={on ? 'true' : undefined}
          aria-label={`#${node.path}, ${node.count} to do`}
          sx={{
            display: 'flex', width: '100%', minHeight: 44, alignItems: 'center', gap: 2,
            pl: 2 + depth * 5, pr: 2, borderRadius: '4px', textAlign: 'left',
            fontSize: '1rem', fontWeight: on ? 700 : 500, color: p.ink,
            '&:active': { backgroundColor: p.fill },
            '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 },
          }}
        >
          <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {depth ? '/' : '#'}{node.name}
          </Box>
          <Box component="span" sx={{ color: p.grey, fontSize: '0.9375rem', fontVariantNumeric: 'tabular-nums' }}>
            {node.count || ''}
          </Box>
        </ButtonBase>
        {node.children.length > 0 && (
          <Box component="ul" sx={{ m: 0, p: 0 }}>
            <TreeRows nodes={node.children} depth={depth + 1} active={active} onPick={onPick} p={p} />
          </Box>
        )}
      </Box>
    );
  });
}

/**
 * `end`: a control that sits at the right end of the row, outside its scroll
 * (Today's phone "Reorder", which used to cost a 48px line of its own — UX
 * review 2026-11-18 #1).
 */
export default function TagFilter({ end = null }) {
  const { tagFilter, setTagFilter, corpus } = usePen();
  const theme = useTheme();
  const p = penOf(theme);
  const [open, setOpen] = useState(false);
  const tree = useMemo(() => tagForest(corpus), [corpus]);
  // Compared in the suite tag standard: a `geekSuite` filter is `geek-suite`.
  const active = tagFilter ? normalizeTag(String(tagFilter)) : '';

  // The path to the active tag, one entry per level: home, home/garage.
  const levels = active
    ? active.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))
    : [];
  const inside = active ? busiest(findTagNode(tree, active)?.children) : [];
  const roots = busiest(tree);
  const shown = roots.slice(0, ROW_TAGS);
  const hasMore = tree.length > shown.length || tree.some((n) => n.children.length > 0);

  const pick = (path) => { setTagFilter(path); setOpen(false); };

  if (tree.length === 0 && !active) return end ? <Box data-chip-row sx={{ display: 'flex', justifyContent: 'flex-end' }}>{end}</Box> : null;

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
      {active ? (
        <>
          <Chip active={false} onClick={() => setTagFilter(null)}>All</Chip>
          {levels.map((path, i) => {
            const last = i === levels.length - 1;
            return (
              <Chip
                key={path}
                active={last}
                aria-label={`#${path}`}
                // The level that is on goes back up one; a level above it is chosen.
                onClick={() => setTagFilter(last ? parentTag(path) || null : path)}
              >
                {i ? `/${path.split('/').pop()}` : `#${path}`}
              </Chip>
            );
          })}
          {inside.map((node) => (
            <Chip key={node.path} active={false} aria-label={`#${node.path}`} onClick={() => setTagFilter(node.path)}>
              /{node.name}
            </Chip>
          ))}
        </>
      ) : (
        shown.map((node) => (
          <Chip key={node.path} active={false} onClick={() => setTagFilter(node.path)}>
            #{node.name}
          </Chip>
        ))
      )}
      {(hasMore || active) && (
        <ButtonBase
          onClick={() => setOpen(true)}
          data-all-tags
          sx={{ minHeight: 44, px: 2, flexShrink: 0, whiteSpace: 'nowrap', fontSize: '0.9375rem', color: 'text.secondary', textDecoration: 'underline', textUnderlineOffset: '3px', borderRadius: '4px' }}
        >
          All tags…
        </ButtonBase>
      )}

      <GeekSheet open={open} onClose={() => setOpen(false)} title="Tags"
        description="A tag shows its tasks and the ones in the tags inside it."
        maxWidth="xs"
      >
        <Box component="ul" sx={{ m: 0, p: 0, pb: 2 }}>
          <Box component="li" sx={{ listStyle: 'none' }}>
            <ButtonBase
              onClick={() => { setTagFilter(null); setOpen(false); }}
              aria-current={active ? undefined : 'true'}
              sx={{ display: 'flex', width: '100%', minHeight: 44, pl: 2, pr: 2, justifyContent: 'flex-start', borderRadius: '4px', fontSize: '1rem', fontWeight: active ? 500 : 700, color: p.ink, '&:active': { backgroundColor: p.fill } }}
            >
              All tasks
            </ButtonBase>
          </Box>
          <TreeRows nodes={tree} depth={0} active={active} onPick={pick} p={p} />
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
