/**
 * AlsoTagged — with a tag filter on, one quiet line under it: "Also tagged:
 * 3 notes · 2 things" (2026-12-05; Chef's "recall links to related items
 * across apps by tags"). A tap opens the list; each line opens that note in
 * NoteGeek or that thing in ThingGeek.
 *
 * The line counts what sits under the tag or anything inside it, like the
 * filter does. It reads `SuiteTagsContext`: nothing found, the read failed or
 * the server is away — no line, no message. A thing is its name only (the
 * gateway never sends an identifier here).
 */
import { useState } from 'react';
import { Box, ButtonBase } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { GeekSheet } from '@geeksuite/ui';
import { normalizeTag } from '@geeksuite/tags';
import { penOf } from '../../theme/pen';
import { usePen } from '../../context/PenContext';
import { useSuiteTagData } from '../../context/SuiteTagsContext';

const KINDS = [
  { app: 'notegeek', one: 'note', many: 'notes', heading: 'Notes' },
  { app: 'thinggeek', one: 'thing', many: 'things', heading: 'Things' },
];

export default function AlsoTagged() {
  const { tagFilter } = usePen();
  const { also, alsoTag } = useSuiteTagData();
  const theme = useTheme();
  const p = penOf(theme);
  const [open, setOpen] = useState(false);
  const tag = tagFilter ? normalizeTag(String(tagFilter)) : '';
  if (!tag || alsoTag !== tag) return null;

  const groups = KINDS
    .map((kind) => ({ ...kind, items: also.filter((item) => item.app === kind.app) }))
    .filter((group) => group.items.length > 0);
  if (groups.length === 0) return null;
  const words = groups.map((g) => `${g.items.length} ${g.items.length === 1 ? g.one : g.many}`).join(' · ');

  return (
    <>
      <ButtonBase
        onClick={() => setOpen(true)}
        data-also-tagged
        sx={{
          display: 'flex', minHeight: 44, mt: 1, px: 1, ml: -1, borderRadius: '4px',
          fontSize: '0.9375rem', color: p.grey, textAlign: 'left',
          '@media (hover: hover)': { '&:hover': { color: p.ink } },
          '&:active': { backgroundColor: p.fill },
          '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 },
        }}
      >
        <span>
          Also tagged: <Box component="span" sx={{ textDecoration: 'underline', textUnderlineOffset: '3px' }}>{words}</Box>
        </span>
      </ButtonBase>

      <GeekSheet open={open} onClose={() => setOpen(false)} title={`Also tagged #${tag}`}
        description="In NoteGeek and ThingGeek. A line opens it there."
        maxWidth="xs"
      >
        <Box sx={{ pb: 2 }}>
          {groups.map((group) => (
            <Box key={group.app} component="section" aria-label={group.heading} sx={{ pb: 2 }}>
              <Box component="h3" sx={{ m: 0, pt: 2, pb: 1, pl: 2, fontSize: '0.875rem', fontWeight: 700, color: p.grey }}>
                {group.heading}
              </Box>
              <Box component="ul" sx={{ m: 0, p: 0 }}>
                {group.items.map((item) => (
                  <Box key={item.id} component="li" sx={{ listStyle: 'none' }}>
                    <ButtonBase
                      component="a"
                      href={item.url}
                      sx={{
                        display: 'block', width: '100%', minHeight: 44, py: 2, px: 2, borderRadius: '4px', textAlign: 'left',
                        color: p.ink, '&:active': { backgroundColor: p.fill },
                        '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 },
                      }}
                    >
                      <Box component="span" sx={{ display: 'block', fontSize: '1rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.title}
                      </Box>
                      {item.snippet && (
                        <Box component="span" sx={{ display: 'block', fontSize: '0.875rem', color: p.grey, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.snippet}
                        </Box>
                      )}
                    </ButtonBase>
                  </Box>
                ))}
              </Box>
            </Box>
          ))}
        </Box>
      </GeekSheet>
    </>
  );
}
