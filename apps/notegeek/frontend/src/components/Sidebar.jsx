import React, { useState, useCallback, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
    List,
    ListItem,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Typography,
    CircularProgress,
    Box,
    TextField,
    InputAdornment,
    IconButton,
    useTheme,
    alpha,
} from '@mui/material';
import { GeekEmptyState, GeekErrorState } from '@geeksuite/ui';
import { useDeviceLibrary } from '../offline/useDeviceLibrary.js';
// Deep-import (see MarkdownEditor.jsx for why) instead of the
// '@mui/icons-material' barrel.
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import TagIcon from '@mui/icons-material/LocalOffer';
import AllNotesIcon from '@mui/icons-material/AutoStoriesOutlined';
import ArchiveOutlined from '@mui/icons-material/ArchiveOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import ForumOutlined from '@mui/icons-material/ForumOutlined';
import GroupsOutlined from '@mui/icons-material/GroupsOutlined';
import MoreIcon from '@mui/icons-material/MoreHoriz';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { GeekSidebar, geekLayout, geekMedia, geekTarget, useGeekShell } from '@geeksuite/ui';
import TagContextMenu from './TagContextMenu';
import { gql, useQuery } from '@apollo/client';
import { graphiteTokens } from '../theme/tokens';
import { tagTree as buildTagTree, filterTagTree } from '@geeksuite/tags';
import { navSections, activeNavId } from './navConfig';
import TodayOutlined from '@mui/icons-material/TodayOutlined';
import AllInboxOutlined from '@mui/icons-material/AllInboxOutlined';
import { useOneOnOneRoot } from './oneOnOne/useOneOnOne';
import { KIND_LISTS, isOneOnOnePath, oneOnOnesPath } from '../utils/noteKinds';

const GET_TAGS = gql`
  query GetNoteTags {
    noteTags
  }
`;

// Note counts per tag. `noteTags` is a bare string list, so the counts come
// from the notes themselves — ids and tags only, nothing heavy. It is a
// `notes` root field, so every note write evicts it with the tag index
// (graphql/cacheUpdates.js) and the counts stay honest.
const GET_TAG_COUNTS = gql`
  query GetNoteTagCounts {
    notes {
      id
      tags
    }
  }
`;

// ——— Section label ————————————————————————————————————————————————————
// h6 variant: sentence-case sans in secondary ink — a label, not a stamp.
function SectionLabel({ children, sx }) {
    return (
        <Typography
            variant="h6"
            sx={{
                color: 'text.secondary',
                px: 1.5,
                pt: 1.5,
                pb: 0.5,
                ...sx,
            }}
        >
            {children}
        </Typography>
    );
}

// ——— Tag tree ——————————————————————————————————————————————————————————
//
// A real tree: expand/collapse chevrons, a guide line down each open branch,
// and a note count on every row (a parent counts the distinct notes under
// it — @geeksuite/tags tagTree). Rows are 32px on desktop and 44px in the phone
// drawer (MOBILE_UI_PLAN §2). Each row is a <li> holding three siblings —
// chevron button, the tag link, the "…" button — rather than buttons nested
// inside the link.

const COLLAPSED_KEY = 'notegeek.tagTree.collapsed';

function readCollapsed() {
    try {
        const raw = window.localStorage.getItem(COLLAPSED_KEY);
        const list = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(list) ? list : []);
    } catch {
        return new Set();
    }
}

function writeCollapsed(set) {
    try {
        window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...set]));
    } catch {
        // Private mode / blocked storage: collapse still works for the session.
    }
}

// Sized by the pointer, not the width (tablet wave 2026-11-16): 44 px for a
// finger at ANY width — a 1280 px touch tablet showed this tree at 24/32 px,
// ~5,000 harness hits from a few dozen controls — and compact with a mouse.
const ROW_SX = () => geekTarget({ fine: 32 });
const TOGGLE_FINE = 24;
const toggleBox = {
    width: 44,
    height: 44,
    ...geekTarget({ fine: TOGGLE_FINE, both: true }),
    [geekMedia.fine]: { width: TOGGLE_FINE, height: TOGGLE_FINE, minWidth: TOGGLE_FINE, minHeight: TOGGLE_FINE },
};

function TagTreeRow({ node, level, activePath, isOpen, onToggle, theme, onNavigate, onTagMenu, renderChildren }) {
    const href = `/tags/${encodeURIComponent(node.path)}`;
    const isSelected = activePath === node.path;
    const g = graphiteTokens(theme);
    const hasChildren = node.children.length > 0;

    return (
        <Box component="li" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            <Box
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    mx: '6px',
                    borderRadius: '4px',
                    position: 'relative',
                    ...ROW_SX(),
                    // The tag being viewed: highlighter under ink.
                    bgcolor: isSelected ? g.hl : 'transparent',
                    '&:hover': { bgcolor: isSelected ? g.hl : alpha(g.ink, 0.05) },
                    '&:hover .tag-more-btn, &:focus-within .tag-more-btn': { opacity: 1 },
                }}
            >
                {/* Indent + chevron (or a spacer the same width) */}
                <Box sx={{ width: level * 14, flexShrink: 0 }} />
                {hasChildren ? (
                    <IconButton
                        size="small"
                        onClick={() => onToggle(node.path)}
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${node.path}`}
                        sx={{
                            ...toggleBox,
                            p: 0,
                            flexShrink: 0,
                            color: isSelected ? g.onHl : 'text.secondary',
                            borderRadius: '4px',
                            '&:hover': { color: 'text.primary', bgcolor: 'transparent' },
                        }}
                    >
                        <ChevronRightIcon
                            sx={{
                                fontSize: 16,
                                transform: isOpen ? 'rotate(90deg)' : 'none',
                                transition: 'transform 120ms ease',
                                '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
                            }}
                        />
                    </IconButton>
                ) : (
                    <Box sx={{ width: 44, flexShrink: 0, [geekMedia.fine]: { width: TOGGLE_FINE } }} />
                )}

                <Box
                    component={Link}
                    to={href}
                    onClick={onNavigate}
                    aria-current={isSelected ? 'page' : undefined}
                    onContextMenu={(e) => { e.preventDefault(); onTagMenu(e.currentTarget, node.path); }}
                    sx={{
                        flex: 1,
                        minWidth: 0,
                        alignSelf: 'stretch',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        pl: '2px',
                        pr: '4px',
                        textDecoration: 'none',
                        color: isSelected ? g.onHl : 'text.secondary',
                        borderRadius: '4px',
                        '&:hover': { color: isSelected ? g.onHl : 'text.primary' },
                        '&:focus-visible': { outline: `2px solid ${g.ink}`, outlineOffset: -2 },
                    }}
                >
                    <Box
                        component="span"
                        sx={{
                            flex: 1,
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontSize: '0.8125rem',
                            fontWeight: isSelected ? 600 : 400,
                        }}
                    >
                        {node.name}
                    </Box>
                    {node.count !== null && (
                        <Box
                            component="span"
                            sx={{
                                flexShrink: 0,
                                fontFamily: theme.typography.fontFamilyMono,
                                fontSize: '0.75rem',
                                color: isSelected ? g.onHl : 'text.secondary',
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            {node.count}
                        </Box>
                    )}
                </Box>

                {/* Discoverable "..." button — visible on hover or focus */}
                <IconButton
                    className="tag-more-btn"
                    size="small"
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); onTagMenu(e.currentTarget, node.path); }}
                    sx={{
                        opacity: 0,
                        p: 0.25,
                        mr: '2px',
                        ...geekTarget({ fine: TOGGLE_FINE, both: true }),
                        // A finger has no hover, so the menu — the only way to
                        // rename, move or delete a tag there — is always shown
                        // (a touch tablet in landscape too, not only a phone).
                        [geekMedia.coarse]: { opacity: 1 },
                        '@media (hover: none)': { opacity: 1 },
                        color: isSelected ? g.onHl : 'text.secondary',
                        transition: 'opacity 100ms ease, color 100ms ease',
                        '&:hover': { color: isSelected ? g.onHl : 'text.primary', bgcolor: 'transparent' },
                        '&:focus-visible': { opacity: 1 },
                    }}
                    aria-label={`Tag options for ${node.path}`}
                >
                    <MoreIcon sx={{ fontSize: 14 }} />
                </IconButton>
            </Box>

            {hasChildren && isOpen && renderChildren(node.children, level + 1, node.path)}
        </Box>
    );
}

function TagTree({ nodes, activePath, collapsed, forceOpen, onToggle, theme, onNavigate, onTagMenu }) {
    const render = (list, level, parentPath) => (
        <Box
            component="ul"
            aria-label={parentPath ? `Tags under ${parentPath}` : 'Tags'}
            sx={{
                m: 0,
                p: 0,
                position: 'relative',
                // The guide line down an open branch, under the parent's chevron.
                ...(level > 0 ? {
                    '&::before': {
                        content: '""',
                        position: 'absolute',
                        top: 0,
                        bottom: 6,
                        left: `${6 + (level - 1) * 14 + 12}px`,
                        width: '1px',
                        bgcolor: theme.palette.divider,
                        [geekMedia.coarse]: { left: `${6 + (level - 1) * 14 + 22}px` },
                    },
                } : null),
            }}
        >
            {list.map((node) => (
                <TagTreeRow
                    key={node.path}
                    node={node}
                    level={level}
                    activePath={activePath}
                    isOpen={forceOpen || !collapsed.has(node.path)}
                    onToggle={onToggle}
                    theme={theme}
                    onNavigate={onNavigate}
                    onTagMenu={onTagMenu}
                    renderChildren={render}
                />
            ))}
        </Box>
    );
    return render(nodes, 0, null);
}

// ——— Brand: the wordmark with a pass of highlighter under "Note" ————————
// Passed as a node rather than the primitive's `{ monogram, name }` object
// so the highlighter stroke stays exact. `GeekSidebar` still gives it the
// standard 60px block, but a node brand has no built-in link/close
// behavior, so this owns its own `RouterLink` + mobile-drawer close.
function Brand() {
    const theme = useTheme();
    const g = graphiteTokens(theme);
    const { closeNav } = useGeekShell();

    return (
        <Box
            component={Link}
            to="/"
            onClick={closeNav}
            sx={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                px: 2,
                height: geekLayout.topBarHeight,
                textDecoration: 'none',
                color: 'inherit',
            }}
        >
            <Box component="img" src="/icons/favicon.svg" alt="" aria-hidden sx={{ width: 22, height: 22, flexShrink: 0 }} />
            <Typography
                component="div"
                noWrap
                sx={{
                    fontWeight: 650,
                    fontSize: '1rem',
                    letterSpacing: '-0.01em',
                    userSelect: 'none',
                    lineHeight: 1,
                    color: 'text.primary',
                }}
            >
                <Box
                    component="span"
                    sx={theme.palette.mode === 'dark' ? {
                        // At night the swipe covers the whole word, with the
                        // dark ink the highlighter always carries.
                        bgcolor: g.hl,
                        color: g.onHl,
                        borderRadius: '2px',
                        px: '3px',
                        mr: '1px',
                    } : {
                        // By day, a highlighter swipe: the lower half of the word.
                        background: `linear-gradient(transparent 45%, ${g.hl} 45%, ${g.hl} 92%, transparent 92%)`,
                        px: '2px',
                        mx: '-2px',
                    }}
                >
                    Note
                </Box>
                Geek
            </Typography>
        </Box>
    );
}

/**
 * The Tags sheet's header (Notes page on a phone, the rail's Tags on a
 * tablet). GeekSheet's full-snap close button is a 44px target pinned at
 * top 8px, while the header around the title is shorter than that: the ×
 * sat below the title's line and its bottom edge lay on the filter field,
 * so a tap near it could focus the filter (review 2026-11-18 #10). Here the
 * header is the button's height plus 8px above and below, and the title is
 * centred on the same line as the ×, with 8px clear before the field.
 */
export const TAGS_SHEET_HEADER_SX = {
    pt: '8px',
    pb: '8px',
    minHeight: 60,
    boxSizing: 'border-box',
    alignItems: 'center',
};

/**
 * TagsPanel — the tag filter, "All notes" and the tag tree, with the one
 * context menu for every row. The desktop sidebar holds it (as `extras`);
 * on a phone the Notes page opens it in a sheet (there is no drawer).
 *
 * `onNavigate` runs after a row is followed (the sidebar closes its drawer,
 * the phone sheet closes itself).
 */
export function TagsPanel({ onNavigate, stickyBg = 'background.paper' }) {
    const location = useLocation();
    const theme = useTheme();
    const g = graphiteTokens(theme);
    const [tagFilter, setTagFilter] = useState('');
    const [contextMenu, setContextMenu] = useState(null);
    const [selectedTag, setSelectedTag] = useState(null);

    const { data, loading: tagsLoading, error: tagsError, refetch: refetchTags } = useQuery(GET_TAGS, {
        fetchPolicy: 'cache-and-network',
    });
    // Until the server answers (and when it can't be reached), the tags and
    // their counts come from the library this device kept (OFFLINE_PLAN A5).
    const device = useDeviceLibrary();
    const tags = useMemo(() => data?.noteTags || device?.tags || [], [data, device]);
    const haveTags = Boolean(data?.noteTags || device?.tags);
    const { data: countData } = useQuery(GET_TAG_COUNTS, { fetchPolicy: 'cache-and-network' });
    const countNotes = countData?.notes || device?.rows || null;

    const [collapsed, setCollapsed] = useState(readCollapsed);
    const toggleTag = useCallback((path) => {
        setCollapsed((prev) => {
            const next = new Set(prev);
            if (next.has(path)) next.delete(path); else next.add(path);
            writeCollapsed(next);
            return next;
        });
    }, []);

    // Single context menu handler for all tag rows
    const handleTagMenu = useCallback((anchorEl, tagPath) => {
        setContextMenu(anchorEl);
        setSelectedTag(tagPath);
    }, []);

    const handleCloseTagMenu = useCallback(() => {
        setContextMenu(null);
        setSelectedTag(null);
    }, []);

    const tagTree = useMemo(() => buildTagTree(tags, countNotes), [tags, countNotes]);
    const filteredTree = useMemo(() => filterTagTree(tagTree, tagFilter), [tagTree, tagFilter]);

    // The tag this route is showing, and every ancestor of it open, so a deep
    // link never lands on a collapsed branch.
    const activePath = location.pathname.startsWith('/tags/')
        ? decodeURIComponent(location.pathname.slice('/tags/'.length))
        : null;
    const effectiveCollapsed = useMemo(() => {
        if (!activePath) return collapsed;
        const next = new Set(collapsed);
        const parts = activePath.split('/');
        for (let i = 1; i < parts.length; i += 1) next.delete(parts.slice(0, i).join('/'));
        return next;
    }, [collapsed, activePath]);

    // The kinds of note, each its own list (DOCS/NOTE_KINDS_SPEC.md), then
    // Everything: the merged stream, with the count of every note.
    const oneOnOneRoot = useOneOnOneRoot();
    const at = location.pathname.replace(/\/+$/, '') || '/';
    const kindRows = [
        { id: 'notes', label: 'Notes', to: KIND_LISTS.notes.path, Icon: AllNotesIcon, on: at === KIND_LISTS.notes.path },
        { id: 'dailies', label: 'Dailies', to: KIND_LISTS.dailies.path, Icon: TodayOutlined, on: at === KIND_LISTS.dailies.path },
        { id: 'meetings', label: 'Meetings', to: KIND_LISTS.meetings.path, Icon: GroupsOutlined, on: at === KIND_LISTS.meetings.path },
        { id: 'one-on-ones', label: '1:1s', to: oneOnOnesPath(oneOnOneRoot), Icon: ForumOutlined, on: isOneOnOnePath(location.pathname, oneOnOneRoot) },
        { id: 'everything', label: 'Everything', to: KIND_LISTS.everything.path, Icon: AllInboxOutlined, on: at === KIND_LISTS.everything.path, count: countNotes ? countNotes.length : null },
    ];
    const onArchived = location.pathname === '/archived';
    const onDeleted = location.pathname === '/deleted';

    return (
        <>
            <Box sx={{ pb: 1.5 }}>
                {/* Tag filter input — stays put while the tree scrolls under it. */}
                <Box sx={{ px: 1.25, pt: 0.25, pb: 0.75, position: 'sticky', top: 0, zIndex: 1, backgroundColor: stickyBg }}>
                    <TextField
                        size="small"
                        fullWidth
                        placeholder="Filter tags…"
                        value={tagFilter}
                        onChange={(e) => setTagFilter(e.target.value)}
                        inputProps={{ 'aria-label': 'filter tags' }}
                        sx={{
                            '& .MuiOutlinedInput-root': {
                                borderRadius: '8px',
                                fontSize: '0.8125rem',
                                bgcolor: alpha(g.ink, 0.03),
                                transition: 'all 120ms ease',
                                '&:hover': { bgcolor: alpha(g.ink, 0.05) },
                                '&.Mui-focused': { bgcolor: g.sheet },
                                '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: g.ink, borderWidth: 1 },
                            },
                            '& .MuiInputBase-input::placeholder': { color: 'text.secondary', opacity: 1 },
                        }}
                        InputProps={{
                            startAdornment: (
                                <InputAdornment position="start">
                                    <SearchIcon sx={{ fontSize: 15, color: 'text.secondary' }} />
                                </InputAdornment>
                            ),
                            endAdornment: tagFilter && (
                                <InputAdornment position="end">
                                    <IconButton
                                        size="small"
                                        aria-label="Clear tag filter"
                                        onClick={() => setTagFilter('')}
                                        sx={{ color: 'text.secondary', ...geekTarget({ fine: 32, both: true }) }}
                                    >
                                        <ClearIcon sx={{ fontSize: 15 }} />
                                    </IconButton>
                                </InputAdornment>
                            ),
                        }}
                    />
                </Box>

                {/* The kinds, then Everything. Each row is an <li> that
                    CONTAINS the link — a bare ListItemButton put an <a>
                    straight into the <ul> (axe `list`), unseen until a scene
                    first opened the drawer. */}
                <List sx={{ pt: 0, px: 0.75 }}>
                    {kindRows.map(({ id, label, to, Icon, on, count }) => (
                    <ListItem disablePadding key={id}>
                    <ListItemButton
                        component={Link}
                        to={to}
                        selected={on}
                        aria-current={on ? 'page' : undefined}
                        onClick={onNavigate}
                        data-nav-kind={id}
                    >
                        <ListItemIcon sx={{ minWidth: 26 }}>
                            <Icon sx={{ fontSize: 17, color: on ? g.onHl : 'text.secondary' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary={label}
                            primaryTypographyProps={{ fontSize: '0.8125rem', fontWeight: on ? 600 : 400 }}
                        />
                        {count != null && (
                            <Typography
                                component="span"
                                variant="caption"
                                sx={{ color: on ? g.onHl : 'text.secondary', fontVariantNumeric: 'tabular-nums' }}
                            >
                                {count}
                            </Typography>
                        )}
                    </ListItemButton>
                    </ListItem>
                    ))}
                    {/* Archived (DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md U7): a
                        secondary place, beside All notes rather than a tab. */}
                    <ListItem disablePadding>
                    <ListItemButton
                        component={Link}
                        to="/archived"
                        selected={onArchived}
                        aria-current={onArchived ? 'page' : undefined}
                        onClick={onNavigate}
                        data-nav-archived=""
                    >
                        <ListItemIcon sx={{ minWidth: 26 }}>
                            <ArchiveOutlined sx={{ fontSize: 17, color: onArchived ? g.onHl : 'text.secondary' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary="Archived"
                            primaryTypographyProps={{ fontSize: '0.8125rem', fontWeight: onArchived ? 600 : 400 }}
                        />
                    </ListItemButton>
                    </ListItem>
                    {/* Recently deleted (C4, review 2026-11 1.19): deleted notes
                        wait here 30 days. Beside Archived, same weight. */}
                    <ListItem disablePadding>
                    <ListItemButton
                        component={Link}
                        to="/deleted"
                        selected={onDeleted}
                        aria-current={onDeleted ? 'page' : undefined}
                        onClick={onNavigate}
                        data-nav-deleted=""
                    >
                        <ListItemIcon sx={{ minWidth: 26 }}>
                            <DeleteOutline sx={{ fontSize: 17, color: onDeleted ? g.onHl : 'text.secondary' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary="Recently deleted"
                            primaryTypographyProps={{ fontSize: '0.8125rem', fontWeight: onDeleted ? 600 : 400 }}
                        />
                    </ListItemButton>
                    </ListItem>
                </List>

                {/* Tag tree */}
                {tagsLoading && !haveTags && (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
                        <CircularProgress size={16} sx={{ color: 'text.secondary' }} />
                    </Box>
                )}
                {tagsError && !haveTags && (
                    <GeekErrorState
                        compact
                        sx={{ mx: 1.5, my: 1 }}
                        error={tagsError}
                        onRetry={() => refetchTags()}
                    />
                )}
                {(haveTags || (!tagsLoading && !tagsError)) && tagTree.length === 0 && (
                    <GeekEmptyState
                        compact
                        icon={<TagIcon sx={{ fontSize: 24 }} />}
                        title="No tags yet"
                        titleSx={{ typography: 'body2', color: 'text.secondary', mb: 0.25 }}
                        description="Add tags to your notes to organize them here"
                        descriptionSx={{ typography: 'caption' }}
                    />
                )}
                {(haveTags || (!tagsLoading && !tagsError)) && filteredTree.length > 0 && (
                    <TagTree
                        nodes={filteredTree}
                        activePath={activePath}
                        collapsed={effectiveCollapsed}
                        // While filtering, show every match in place.
                        forceOpen={Boolean(tagFilter.trim())}
                        onToggle={toggleTag}
                        theme={theme}
                        onNavigate={onNavigate}
                        onTagMenu={handleTagMenu}
                    />
                )}
                {!tagsLoading && !tagsError && tagFilter && filteredTree.length === 0 && (
                    <GeekEmptyState
                        compact
                        description={`No tags match "${tagFilter}"`}
                        descriptionSx={{ typography: 'caption' }}
                    />
                )}
            </Box>

            {/* Single context menu for all tag rows */}
            <TagContextMenu
                anchorEl={contextMenu}
                open={Boolean(contextMenu)}
                onClose={handleCloseTagMenu}
                tag={selectedTag}
            />
        </>
    );
}

/**
 * Sidebar — desktop's permanent column: the brand, Home, then the Tags
 * panel. New lives in the top bar (NewNoteMenu) and search in the top bar's
 * box, so neither is repeated here.
 */
function Sidebar() {
    const location = useLocation();
    const theme = useTheme();
    const g = graphiteTokens(theme);
    const { closeNav } = useGeekShell();
    const activeId = activeNavId(location.pathname);

    /**
     * The Tags panel as `extras` — `GeekSidebar`'s `sections` box is the only
     * slot with its own scroll region by default; `extrasGrow` gives the tag
     * tree (the thing that can grow arbitrarily large) the rest of the height
     * and its own scroll, so the footer stays on screen. It used to be capped
     * at 40vh with a faint scrollbar, so the last tags sat below the fold of a
     * box that looked finished (Chef, 2026-09-24).
     */
    const collectionsExtras = (
        <Box sx={{ borderTop: `1px solid ${theme.palette.divider}` }}>
            <SectionLabel>Tags</SectionLabel>
            <TagsPanel onNavigate={closeNav} />
        </Box>
    );

    const thumb = alpha(g.ink, 0.3);

    return (
        <GeekSidebar
            brand={<Brand />}
            chromeSx={{ flexShrink: 0 }}
            sections={navSections}
            activeId={activeId}
            extras={collectionsExtras}
            extrasGrow
            extrasSx={{
                scrollbarWidth: 'thin',
                scrollbarColor: `${thumb} transparent`,
                '&::-webkit-scrollbar': { width: 6 },
                '&::-webkit-scrollbar-track': { backgroundColor: 'transparent' },
                '&::-webkit-scrollbar-thumb': { backgroundColor: thumb, borderRadius: 3 },
            }}
            itemSx={{
                color: 'text.secondary',
                '& .MuiListItemText-primary': { fontSize: '0.8125rem' },
                '&.Mui-selected .MuiListItemText-primary': { fontWeight: 600, color: g.onHl },
                '&.Mui-selected .MuiListItemIcon-root': { color: g.onHl },
            }}
        />
    );
}

export default Sidebar;
