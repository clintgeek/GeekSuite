import React from 'react';
import { Link } from 'react-router-dom';
import {
    Typography,
    Box,
    ButtonBase,
    useTheme,
} from '@mui/material';
import { formatRelativeTime } from '../../utils/dateUtils';
import { previewText } from '../../utils/previewText';
import { rowTitle } from '../../utils/noteTitle';
import { rowTagLabels } from '../../utils/tagPath';
import { highlightTerms, termRegExp } from '../../utils/highlightTerms';
import { graphiteTokens } from '../../theme/tokens';
import TypeIcon from './TypeIcon';
import { NoteThumb } from './NotePreview';
import { normalizeNoteType } from './noteTypeMeta';
// Deep-import (see MarkdownEditor.jsx for why) instead of the
// '@mui/icons-material' barrel.
import PushPin from '@mui/icons-material/PushPin';
import CheckBox from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlank from '@mui/icons-material/CheckBoxOutlineBlank';
import { useLongPress } from '../../hooks/useLongPress';
import { useCurrentNoteId } from '../../hooks/useNoteFormFactor';

// ─── helpers ──────────────────────────────────────────────────────────────────

function getPreview(note, maxLen = 120) {
    if (note.snippet) return note.snippet;
    const type = normalizeNoteType(note.type);
    if (type === 'handwritten') return '';
    // List rows carry the server's plain-text `preview`, not the body (5.1).
    if (typeof note.content !== 'string') {
        const p = typeof note.preview === 'string' ? note.preview.trim() : '';
        return p.length > maxLen ? `${p.slice(0, maxLen - 1).trimEnd()}…` : p;
    }
    return previewText(note.content, type, maxLen, { shape: true });
}

/** The note's own words, uncut, for naming an untitled row (utils/noteTitle.js). */
function plainWords(note) {
    if (typeof note.preview === 'string' && note.preview.trim()) return note.preview;
    const type = normalizeNoteType(note.type);
    if (type === 'handwritten' || typeof note.content !== 'string') return '';
    return previewText(note.content, type, 400, { shape: true });
}

/** Search hits under a pass of highlighter (`mark`, styled in the theme). */
function highlightQuery(text, query) {
    if (!query || !text) return text;
    const terms = highlightTerms(query);
    if (!terms.length) return text;
    const parts = text.split(termRegExp(terms));
    return parts.map((part, i) =>
        terms.includes(part.toLowerCase())
            ? <mark key={i}>{part}</mark>
            : part
    );
}

/**
 * A pinned note's quiet marker — same visual weight as `TypeIcon` (size,
 * `text.secondary`), rendered only when the note is pinned so its
 * accessible name ("Pinned") exists only then. No yellow: the highlighter
 * accent is a fill behind ink, never a glyph or text colour on its own.
 */
function PinGlyph({ size = 14 }) {
    return (
        <Box
            component="span"
            role="img"
            aria-label="Pinned"
            title="Pinned"
            sx={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                color: 'text.secondary',
                lineHeight: 0,
            }}
        >
            <PushPin aria-hidden sx={{ fontSize: size }} />
        </Box>
    );
}

/**
 * A search hit found by MEANING, not by the typed words (hybrid search,
 * DOCS/CONTEXT.md §11). Without it a row with no highlighted word looks like
 * a bug. Quiet: small secondary text in the meta line, like the tags.
 */
function MeaningMark() {
    return (
        <Typography
            component="span"
            data-match="meaning"
            title="Found by meaning: it may not contain the words you typed"
            sx={{
                color: 'text.secondary',
                fontSize: '0.75rem',
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
                flexShrink: 0,
                fontStyle: 'italic',
            }}
        >
            by meaning
        </Typography>
    );
}

// ─── NoteRow ──────────────────────────────────────────────────────────────────

/**
 * Shared list row for notes — the same on phone and desktop:
 *
 *   Title ······························ [thumb]
 *   preview (prose clamp, or tinted code)  [    ]
 *   ⌇ work · planning ·················· 2h ago
 *
 * Quiet by design (Graphite): the type is a small graphite glyph with an
 * accessible label, tags are plain words, and the time is small lowercase
 * mono at the end of the line. The title is the loudest thing in the row.
 * Sketch notes get a thumbnail (NotePreview.jsx), lazily
 * rendered.
 *
 * Props:
 *  - note:        the note object (id/_id, title, content, type, tags, updatedAt/createdAt)
 *  - to:          if provided, renders as a Link to this path
 *  - onClick:     if provided (and no `to`), renders as a ButtonBase with click handler
 *  - query:       optional search query for term highlighting
 *  - maxPreview:  max preview length (default 120)
 *  - dateField:   which timestamp the row shows ('updatedAt' | 'createdAt')
 *  - tagContext:  the tag view this row is listed in, if any. Inside `house`
 *                 a note tagged `house/garage` reads `garage` (the sub-tag it
 *                 sits in), first — see `rowTagLabels` in utils/tagPath.js.
 *  - prominent:   search's "Best match" (DOCS/CONTEXT.md §11): the passage
 *                 that matched (`why`) whenever there is one, not only for a
 *                 meaning hit, clamped at four lines instead of two.
 *
 * Select mode (DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md U1, hooks/useNoteSelection.js):
 *  - onLongPress:    hold ~500 ms to enter select mode with this row picked;
 *                    the click that ends the press does not navigate.
 *  - selectMode:     the row is a checkbox (`role="checkbox"`) with a 44px
 *                    box in front; a tap toggles it instead of opening.
 *  - selected / onToggleSelect: its state and what a tap does.
 */
function NoteRow({
    note, to, onClick, query, maxPreview = 160, dateField = 'updatedAt', tagContext = null, prominent = false,
    selectMode = false, selected = false, onToggleSelect, onLongPress,
}) {
    const theme = useTheme();
    const type = normalizeNoteType(note.type);
    const isVisual = type === 'handwritten';
    // Hybrid search: a row matched by meaning alone shows the passage that
    // matched and is marked, and nothing in it is highlighted — the typed
    // words are, by definition, not what found it.
    const byMeaning = note.matchedBy === 'meaning';
    const why = (byMeaning || prominent) && note.why ? note.why : null;
    // No title: the row is named by its first words, and the preview carries
    // on after them (a search snippet or matched passage stays as it is).
    const named = rowTitle(note.title, plainWords(note));
    const ownPreview = named.derived && !note.snippet ? named.rest : getPreview(note, maxPreview);
    const preview = why || ownPreview;
    const highlight = byMeaning ? null : query;
    const g = graphiteTokens(theme);

    const noteId = note.id || note._id;
    // A keyword hit on a handwritten note opens at the words on the page
    // (DOCS/HANDWRITING.md §5). Not a meaning hit: its words may not be there.
    const findQuery = query && isVisual && !byMeaning && !note.isLocked && !note.isEncrypted ? String(query).trim() : '';
    const linkTo = to || (findQuery ? `/notes/${noteId}?find=${encodeURIComponent(findQuery)}` : `/notes/${noteId}`);
    // Two-pane: the note open beside the list is this row (Layout.jsx).
    const currentNoteId = useCurrentNoteId();
    const current = !selectMode && noteId != null && currentNoteId === String(noteId);

    // Live in select mode too. A long press turns this row into a checkbox
    // mid-gesture, and the click that ends the press lands on the NEW
    // element — without the hook's swallow it would untick the row it just
    // ticked. In select mode a hold toggles, the same as a tap, and the next
    // pointerdown clears the swallow even if a browser sent no click.
    const longPress = useLongPress(onLongPress || selectMode
        ? () => (selectMode ? onToggleSelect?.(note) : onLongPress?.(note))
        : null);

    const buttonProps = selectMode
        ? {
            ...longPress,
            onClick: () => onToggleSelect?.(note),
            role: 'checkbox',
            'aria-checked': selected,
        }
        : to || !onClick
            ? { component: Link, to: linkTo, ...longPress }
            : { onClick, ...longPress };
    // On the highlighter wash of a selected row the secondary ink is too
    // faint at night, so everything on it is ink.
    const subInk = selected ? g.ink : 'text.secondary';

    const tags = note.tags || [];
    const tagLabels = rowTagLabels(tags, tagContext);
    const when = note[dateField] || note.updatedAt || note.createdAt;

    return (
        <ButtonBase
            {...buttonProps}
            data-note-row={type}
            data-selected={selectMode ? String(selected) : undefined}
            aria-current={current ? 'page' : undefined}
            sx={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '12px',
                width: '100%',
                minHeight: 44,
                textAlign: 'left',
                py: '12px',
                px: '8px',
                borderRadius: '4px',
                textDecoration: 'none',
                color: 'inherit',
                transition: 'background-color 120ms ease',
                ...(selected || current ? { bgcolor: g.hlSoft } : null),
                '&:hover': { bgcolor: selected || current ? g.hlSoft : g.paper },
                // A held row must not start a text selection or Android's
                // link callout under the finger.
                ...(onLongPress || selectMode ? { WebkitTouchCallout: 'none', userSelect: 'none' } : null),
                '&:focus-visible': { outline: `2px solid ${g.ink}`, outlineOffset: -2 },
                '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
            }}
        >
            {selectMode && (
                <Box
                    component="span"
                    aria-hidden
                    data-select-box=""
                    sx={{
                        flexShrink: 0,
                        width: 44,
                        height: 44,
                        mt: '-12px',
                        mb: '-12px',
                        ml: '-8px',
                        mr: '-8px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: selected ? g.ink : 'text.secondary',
                    }}
                >
                    {selected ? <CheckBox sx={{ fontSize: 22 }} /> : <CheckBoxOutlineBlank sx={{ fontSize: 22 }} />}
                </Box>
            )}
            <Box sx={{ flex: 1, minWidth: 0 }}>
                {/* Title */}
                <Typography
                    component="div"
                    sx={{
                        color: 'text.primary',
                        fontWeight: 600,
                        fontSize: '0.9375rem',
                        letterSpacing: '-0.005em',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        lineHeight: 1.4,
                    }}
                >
                    {highlight ? highlightQuery(named.title, highlight) : named.title}
                </Typography>

                {/* Preview */}
                {preview ? (
                    <Typography
                        component="div"
                        sx={{
                            color: prominent ? 'text.primary' : subInk,
                            fontSize: prominent ? '0.875rem' : '0.8125rem',
                            lineHeight: 1.5,
                            mt: prominent ? '4px' : '2px',
                            overflow: 'hidden',
                            display: '-webkit-box',
                            WebkitLineClamp: prominent ? 4 : 2,
                            WebkitBoxOrient: 'vertical',
                            wordBreak: 'break-word',
                        }}
                    >
                        {highlight ? highlightQuery(preview, highlight) : preview}
                    </Typography>
                ) : null}

                {/* Meta line: type glyph, tags, time */}
                <Box
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        mt: '6px',
                        minWidth: 0,
                    }}
                >
                    {note.pinned && <PinGlyph size={14} />}
                    <TypeIcon type={type} size={15} />
                    {byMeaning && <MeaningMark />}
                    {tagLabels.length > 0 && (
                        <Typography
                            component="span"
                            title={tags.join(', ')}
                            sx={{
                                color: subInk,
                                fontSize: '0.8125rem',
                                lineHeight: 1.2,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                minWidth: 0,
                            }}
                        >
                            {tagLabels.slice(0, 2).join(' · ')}
                            {tagLabels.length > 2 ? ` +${tagLabels.length - 2}` : ''}
                        </Typography>
                    )}
                    <Box sx={{ flex: 1 }} />
                    <Typography
                        component="span"
                        variant="caption"
                        sx={{ color: subInk, whiteSpace: 'nowrap', flexShrink: 0, lineHeight: 1.2 }}
                    >
                        {formatRelativeTime(when)}
                    </Typography>
                </Box>
            </Box>

            {isVisual && <NoteThumb note={note} />}
        </ButtonBase>
    );
}

export default NoteRow;
