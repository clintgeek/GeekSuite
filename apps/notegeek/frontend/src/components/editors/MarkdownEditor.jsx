import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    Box,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    useMediaQuery,
    useTheme,
} from '@mui/material';
import FormatBold from '@mui/icons-material/FormatBold';
import FormatItalic from '@mui/icons-material/FormatItalic';
import TitleIcon from '@mui/icons-material/Title';
import FormatListBulleted from '@mui/icons-material/FormatListBulleted';
import CheckBoxOutlined from '@mui/icons-material/CheckBoxOutlined';
import FormatQuote from '@mui/icons-material/FormatQuote';
import Code from '@mui/icons-material/Code';
import LinkIcon from '@mui/icons-material/Link';
import EditorToolbar, { ToolButton, ToolSeparator } from './EditorToolbar';
import { insertLink, toggleLinePrefix, toggleWrap } from '../../utils/markdownFormat';
// Deep-import each icon (here and across notegeek) rather than the
// '@mui/icons-material' barrel: it re-exports 2000+ icons and is
// catastrophically slow to load under Vite's SSR module runner (the one
// vitest uses for jsdom tests), which made whole test files take minutes to
// tear down.
import Edit from '@mui/icons-material/Edit';
import Visibility from '@mui/icons-material/Visibility';
import ReactMarkdown from 'react-markdown';
// See NoteViewer: the preview and the viewer must agree about what markdown
// is, or the editor shows something the saved note will not.
import { MARKDOWN_COMPONENTS, markdownOverflowSx } from '../notes/markdownComponents';
import { graphiteTokens, tapTarget44 } from '../../theme/tokens';
import { useMarkdownPlugins } from '../../hooks/useNoteLinks';
import WikiLinkPicker from './WikiLinkPicker';
import { useTitleOptions, PICKER_LISTBOX_ID, pickerOptionId } from '../../hooks/useTitleOptions';
import { openWikiLink, completeWikiLink } from '../../utils/wikiLinks';
import { TOUCH_TARGET_MEDIA } from '../../hooks/useNoteFormFactor';
import { EDITOR_FONT_DEFAULT, editorFontSize } from '../../utils/editorFontSize';
import { caretRect } from '../../utils/caretPosition';

/** The nearest ancestor that scrolls vertically (NoteShell's page), or null. */
function scrollParentOf(el) {
    for (let node = el?.parentElement; node; node = node.parentElement) {
        const { overflowY } = window.getComputedStyle(node);
        if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    }
    return null;
}

/**
 * Bring the caret into view: the textarea grows with its text and the PAGE
 * scrolls (NoteShell), so focusing it scrolls to its top, not to the caret.
 * The caret goes about a third of the way down, above where a phone's
 * keyboard will rise.
 */
function scrollCaretIntoView(textarea, index) {
    const scroller = scrollParentOf(textarea);
    const rect = caretRect(textarea, index);
    if (!scroller || !rect) return;
    const box = scroller.getBoundingClientRect();
    const target = scroller.scrollTop + (rect.top - box.top) - box.height / 3;
    scroller.scrollTop = Math.max(0, target);
}

/**
 * MarkdownEditor — markdown editing with a preview, rendered by
 * react-markdown. Two modes: edit and preview. (Split, source and preview
 * side by side, was removed overnight 2026-11-29: the same text drawn a third
 * way. The read-only viewer is the rendered note, one tap away.)
 *
 * `autoFocus` puts the caret in the body when it opens (a new typed note:
 * the first thing anyone does is type). `initialCaret` puts it at that
 * character and scrolls it into view (a tap on the viewer's text, see
 * utils/tapToWrite.js); it implies focus.
 *
 * The toolbar (EditorToolbar) carries markdown formatting — heading, bold,
 * italic, list, checklist, quote, code, link — as edits to the textarea's
 * own text (utils/markdownFormat.js), and the mode switch. On a phone it docks
 * above the keyboard; the formatting buttons hide in preview, where there is
 * no text to format.
 *
 * The source is written in the sans, not mono: a markdown note is prose that
 * happens to have a few asterisks in it.
 *
 * The AI Tidy button lived here until 2026-09-22 and was removed with the
 * feature (see `DOCS/ARCHIVE/WORK_LOG_2026-09.md`). Compose, in the note's action row,
 * is what replaced it.
 */
const FORMATS = [
    { label: 'Heading', Icon: TitleIcon, apply: (t, a, b) => toggleLinePrefix(t, a, b, '## ') },
    { label: 'Bold', Icon: FormatBold, apply: (t, a, b) => toggleWrap(t, a, b, '**') },
    { label: 'Italic', Icon: FormatItalic, apply: (t, a, b) => toggleWrap(t, a, b, '_') },
    'sep',
    { label: 'Bullet list', Icon: FormatListBulleted, apply: (t, a, b) => toggleLinePrefix(t, a, b, '- ') },
    { label: 'Checklist', Icon: CheckBoxOutlined, apply: (t, a, b) => toggleLinePrefix(t, a, b, '- [ ] ') },
    { label: 'Quote', Icon: FormatQuote, apply: (t, a, b) => toggleLinePrefix(t, a, b, '> ') },
    'sep',
    { label: 'Code', Icon: Code, apply: (t, a, b) => toggleWrap(t, a, b, '`') },
    { label: 'Link', Icon: LinkIcon, apply: (t, a, b) => insertLink(t, a, b) },
];

function MarkdownEditor({ content = '', setContent, isLoading, readOnly = false, fontSize = EDITOR_FONT_DEFAULT, autoFocus = false, initialCaret = null }) {
    const theme = useTheme();
    const isMobile = useMediaQuery('(max-width:600px)');
    const markdownPlugins = useMarkdownPlugins();
    const g = graphiteTokens(theme);
    const [viewMode, setViewMode] = useState(readOnly ? 'preview' : 'edit');
    const inputRef = useRef(null);
    // Where the selection goes after a toolbar edit re-renders the text.
    const pendingSelection = useRef(null);
    useLayoutEffect(() => {
        const sel = pendingSelection.current;
        const el = inputRef.current;
        if (!sel || !el) return;
        pendingSelection.current = null;
        el.focus({ preventScroll: true });
        el.setSelectionRange(sel.start, sel.end);
    });

    // The caret where writing starts: once, when the editor opens.
    const focusedOnce = useRef(false);
    useEffect(() => {
        if (focusedOnce.current || readOnly || isLoading) return;
        const wantsCaret = Number.isInteger(initialCaret);
        if (!wantsCaret && !autoFocus) return;
        const el = inputRef.current;
        if (!el) return;
        focusedOnce.current = true;
        const at = wantsCaret ? Math.max(0, Math.min(initialCaret, el.value.length)) : el.value.length;
        el.focus({ preventScroll: true });
        el.setSelectionRange(at, at);
        if (wantsCaret) scrollCaretIntoView(el, at);
    }, [autoFocus, initialCaret, readOnly, isLoading]);

    // ── The [[ picker ─────────────────────────────────────────────────────
    // Open while the caret sits right after an unfinished `[[query`. Esc
    // dismisses it for that `[[` (it reopens at the next one).
    const [link, setLink] = useState(null); // { start, query, caret }
    const [activeIndex, setActiveIndex] = useState(0);
    const dismissedAt = useRef(null);
    const options = useTitleOptions(link?.query ?? '', Boolean(link));
    const pickerOpen = Boolean(link) && options.length > 0;

    const syncLink = (text, caret) => {
        const open = openWikiLink(text, caret);
        if (!open || dismissedAt.current === open.start) {
            if (!open) dismissedAt.current = null;
            setLink(null);
            return;
        }
        setLink((prev) => {
            if (!prev || prev.query !== open.query) setActiveIndex(0);
            return { ...open, caret };
        });
    };

    const chooseLink = (note) => {
        const el = inputRef.current;
        if (!link || !el) return;
        const done = completeWikiLink(content, { start: link.start, caret: el.selectionStart }, note);
        pendingSelection.current = { start: done.caret, end: done.caret };
        setLink(null);
        setContent(done.text);
    };

    const handleKeyDown = (e) => {
        if (!pickerOpen) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((i) => (i + 1) % options.length);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => (i - 1 + options.length) % options.length);
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            chooseLink(options[Math.min(activeIndex, options.length - 1)]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            dismissedAt.current = link.start;
            setLink(null);
        }
    };

    const applyFormat = (format) => {
        const el = inputRef.current;
        const start = el ? el.selectionStart : content.length;
        const end = el ? el.selectionEnd : content.length;
        const edit = format.apply(content, start, end);
        pendingSelection.current = { start: edit.start, end: edit.end };
        setContent(edit.text);
    };
    const handleViewModeChange = (event, newMode) => {
        if (newMode !== null) {
            setViewMode(newMode);
        }
    };

    const renderEditor = () => (
        <TextField
            placeholder="Start writing…"
            inputRef={inputRef}
            inputProps={{
                'aria-label': 'Note body',
                // The textarea stays focused while the [[ picker is open and
                // points at its active row.
                'aria-autocomplete': 'list',
                ...(pickerOpen ? {
                    'aria-controls': PICKER_LISTBOX_ID,
                    'aria-activedescendant': pickerOptionId(Math.min(activeIndex, options.length - 1)),
                } : {}),
            }}
            value={content}
            onChange={(e) => {
                setContent(e.target.value);
                syncLink(e.target.value, e.target.selectionStart);
            }}
            onKeyDown={handleKeyDown}
            onSelect={(e) => {
                if (link && e.target.selectionStart !== link.caret) syncLink(e.target.value, e.target.selectionStart);
            }}
            onBlur={() => setLink(null)}
            multiline
            fullWidth
            variant="standard"
            disabled={isLoading || readOnly}
            InputProps={{
                disableUnderline: true,
            }}
            sx={{
                // The scroll lives on the input ROOT, and the textarea inside
                // it is left alone to grow.
                //
                // This used to set `height: 100% !important` and
                // `overflow: auto !important` on `.MuiInputBase-input`, which
                // looked like "make the textarea fill the pane" and did the
                // opposite. A `multiline` TextField grows by measuring the
                // content with a hidden shadow textarea and writing the result
                // to the visible one as an INLINE height; `!important` in a
                // stylesheet outranks an inline style, so the measurement was
                // computed correctly and then thrown away. Measured on a
                // note with 80 sections: inline height 8956px, computed height
                // 44.78px — collapsed to about one line, with the whole note
                // scrolling inside that sliver.
                //
                // Since the Lab Notebook pass the page (NoteShell) is the
                // scroller, so the root no longer scrolls either: it grows
                // with the textarea, and the sheet scrolls around it.
                '& .MuiInputBase-root': {
                    alignItems: 'flex-start',
                    p: 0,
                    minHeight: '40vh',
                },
                '& .MuiInputBase-input': {
                    fontFamily: theme.typography.fontFamily,
                    fontSize: `${editorFontSize(fontSize)}px`,
                    lineHeight: 1.65,
                    '&::placeholder': { color: 'text.secondary', opacity: 1 },
                },
            }}
        />
    );

    const renderPreview = () => (
        <Box
            sx={{
                ...markdownOverflowSx,
                minHeight: '40vh',
                '& > :first-child': { mt: 0 },
                '& h1, & h2, & h3, & h4, & h5, & h6': {
                    mt: 2,
                    mb: 1,
                    fontWeight: 600,
                },
                '& h1': { fontSize: '1.75rem' },
                '& h2': { fontSize: '1.5rem' },
                '& h3': { fontSize: '1.25rem' },
                '& p': { mb: 1.5, lineHeight: 1.6 },
                '& ul, & ol': { pl: 3, mb: 1.5 },
                '& li': { mb: 0.5 },
                '& code': {
                    fontFamily: theme.typography.fontFamilyMono,
                    fontSize: '0.85em',
                    bgcolor: 'action.hover',
                    px: 0.5,
                    py: 0.25,
                    borderRadius: 0.5,
                },
                '& pre': {
                    bgcolor: 'action.hover',
                    p: 1.5,
                    borderRadius: 1,
                    overflow: 'auto',
                    '& code': {
                        bgcolor: 'transparent',
                        p: 0,
                    },
                },
                '& blockquote': {
                    borderLeft: 2,
                    borderColor: 'divider',
                    pl: 2,
                    ml: 0,
                    color: 'text.secondary',
                    fontStyle: 'italic',
                },
                '& a': {
                    color: 'text.primary',
                    textDecoration: 'underline',
                    textDecorationColor: g.border,
                    textUnderlineOffset: '2px',
                    '&:hover': { textDecorationColor: 'currentColor' },
                },
                '& hr': {
                    border: 'none',
                    borderTop: 1,
                    borderColor: 'divider',
                    my: 2,
                },
                '& img': {
                    maxWidth: '100%',
                    height: 'auto',
                },
                '& table': {
                    borderCollapse: 'collapse',
                    width: '100%',
                    mb: 2,
                },
                '& th, & td': {
                    border: 1,
                    borderColor: 'divider',
                    p: 1,
                    textAlign: 'left',
                },
                '& th': {
                    bgcolor: 'action.hover',
                    fontWeight: 600,
                },
            }}
        >
            {content ? (
                <ReactMarkdown remarkPlugins={markdownPlugins} components={MARKDOWN_COMPONENTS}>{content}</ReactMarkdown>
            ) : (
                <Box sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
                    Nothing to preview yet...
                </Box>
            )}
        </Box>
    );

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: '1 0 auto' }}>
            {!readOnly && (
                <EditorToolbar
                    label="Markdown formatting"
                    trailing={
                        <ToggleButtonGroup
                            value={viewMode}
                            exclusive
                            onChange={handleViewModeChange}
                            size="small"
                            aria-label="Markdown view"
                            sx={{
                                gap: '2px',
                                '& .MuiToggleButton-root': {
                                    border: 0,
                                    borderRadius: '6px !important',
                                    px: '10px',
                                    py: '4px',
                                    gap: '6px',
                                    fontSize: '0.8125rem',
                                    fontWeight: 500,
                                    textTransform: 'none',
                                    color: 'text.secondary',
                                    [TOUCH_TARGET_MEDIA]: { ...tapTarget44, px: '8px' },
                                    '&.Mui-selected, &.Mui-selected:hover': {
                                        color: g.onHl,
                                        bgcolor: g.hl,
                                    },
                                    '& svg': { fontSize: 17 },
                                },
                            }}
                        >
                            <ToggleButton value="edit" aria-label="edit mode">
                                <Edit fontSize="small" />
                                {!isMobile && 'Edit'}
                            </ToggleButton>
                            <ToggleButton value="preview" aria-label="preview mode">
                                <Visibility fontSize="small" />
                                {!isMobile && 'Preview'}
                            </ToggleButton>
                        </ToggleButtonGroup>
                    }
                >
                    {viewMode !== 'preview' && FORMATS.map((f, i) => (
                        f === 'sep'
                            ? <ToolSeparator key={`sep-${i}`} />
                            : (
                                <ToolButton key={f.label} label={f.label} onClick={() => applyFormat(f)}>
                                    <f.Icon />
                                </ToolButton>
                            )
                    ))}
                </EditorToolbar>
            )}

            {pickerOpen && viewMode !== 'preview' && (
                <WikiLinkPicker
                    options={options}
                    activeIndex={Math.min(activeIndex, options.length - 1)}
                    onHover={setActiveIndex}
                    onChoose={chooseLink}
                    textarea={inputRef.current}
                    caretIndex={link.caret}
                />
            )}

            {/* Content area — grows; the page scrolls */}
            <Box sx={{ flex: '1 0 auto', display: 'flex' }}>
                {viewMode === 'edit' && (
                    <Box sx={{ width: '100%' }}>
                        {renderEditor()}
                    </Box>
                )}

                {viewMode === 'preview' && (
                    <Box sx={{ width: '100%' }}>
                        {renderPreview()}
                    </Box>
                )}

            </Box>

        </Box>
    );
}

export default MarkdownEditor;
