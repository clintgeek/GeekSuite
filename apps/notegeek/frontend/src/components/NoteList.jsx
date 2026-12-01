import React, { useContext, useEffect, useState } from 'react';
import { alpha } from '@mui/material/styles';
import {
    Typography,
    Box,
    ButtonBase,
    Skeleton,
    Divider,
    Menu,
    MenuItem,
    ListItemIcon,
    ListItemText,
    useTheme,
} from '@mui/material';
import LocalOfferOutlined from '@mui/icons-material/LocalOfferOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import Check from '@mui/icons-material/Check';
import { GeekEmptyState, GeekErrorState, GeekSheet, GeekSyncStatus, geekTarget } from '@geeksuite/ui';
import WaitingNotes from './notes/WaitingNotes';
import { applyNoteActionsToRows, noteActionEntries, onNoteActionsChanged } from '../offline/noteActions.js';
import { getApolloContext, useQuery } from '@apollo/client';
import { GET_NOTES_PAGE } from '../graphql/queries';
import { useDeviceLibrary } from '../offline/useDeviceLibrary.js';
import { localNotes } from '../offline/noteLibrary.js';
import NoteRow from './notes/NoteRow';
import { graphiteTokens, layout, tapTarget44 } from '../theme/tokens';
import { NOTE_TYPE_ORDER, noteTypeMeta } from './notes/noteTypeMeta';
import { TagsPanel, TAGS_SHEET_HEADER_SX } from './Sidebar';
import { groupByRecency } from '../utils/recency';
import { useNoteSelection, rowSelectProps } from '../hooks/useNoteSelection';
import { SelectButton, SelectingHeader } from './select/SelectControl';
import SelectionBar from './select/SelectionBar';
import ListColumn, { useListWidth } from './notes/ListColumn';
import { usePhoneLayout } from '../hooks/useNoteFormFactor';

// One page of the list. Keyset paging (5.2): "Show more" asks for the next
// page after the last note shown, so notes past the newest 200 are reachable.
export const NOTE_PAGE_SIZE = 100;

// Type filters: "All" and every type, as short plural labels with the
// type's glyph. One quiet row; the active one is highlighted.
const TYPE_FILTERS = [null, ...NOTE_TYPE_ORDER];
const FILTER_LABELS = {
    markdown: 'Typed',
    handwritten: 'Handwritten',
};

function FilterChip({ type, active, onClick }) {
    const theme = useTheme();
    const g = graphiteTokens(theme);
    const Icon = type ? noteTypeMeta(type).Icon : null;
    return (
        <ButtonBase
            onClick={onClick}
            aria-pressed={active}
            data-type-filter={type || 'all'}
            sx={{
                flexShrink: 0,
                borderRadius: '999px',
                // 44 px for a finger at any width (a 1280 px tablet too), compact with a mouse.
                ...geekTarget({ fine: 30, both: true }),
                '&:focus-visible': { outline: `2px solid ${g.ink}`, outlineOffset: 2 },
                '&:hover .ng-chip': { bgcolor: active ? g.hl : alpha(g.ink, 0.05) },
            }}
        >
            <Box
                component="span"
                className="ng-chip"
                sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    height: 30,
                    px: '12px',
                    borderRadius: '999px',
                    border: `1px solid ${active ? g.ink : 'transparent'}`,
                    bgcolor: active ? g.hl : 'transparent',
                    color: active ? g.onHl : 'text.secondary',
                    fontSize: '0.8125rem',
                    fontWeight: active ? 600 : 500,
                    whiteSpace: 'nowrap',
                }}
            >
                {Icon && <Icon aria-hidden sx={{ fontSize: 16 }} />}
                {type ? FILTER_LABELS[type] : 'All'}
            </Box>
        </ButtonBase>
    );
}

const NOTE_NOUN = ['note', 'notes'];

// Sort options. `menu` is how the choice reads in the sort menu.
const SORT_OPTIONS = [
    { value: 'updated', label: 'Recent', menu: 'Recently edited' },
    { value: 'created', label: 'Created', menu: 'Date created' },
    { value: 'title',   label: 'A-Z', menu: 'Title, A to Z' },
];

/**
 * The sort, as ONE quiet button naming the current order, with a menu
 * (overnight 2026-11-29). It was three buttons side by side, which with the
 * count, Select and Tags made five controls in a row above the first note,
 * for a choice most people make once if ever.
 */
function SortMenu({ value, onChange }) {
    const theme = useTheme();
    const g = graphiteTokens(theme);
    const [anchor, setAnchor] = useState(null);
    const current = SORT_OPTIONS.find((o) => o.value === value) || SORT_OPTIONS[0];
    return (
        <>
            <ButtonBase
                onClick={(e) => setAnchor(e.currentTarget)}
                aria-haspopup="menu"
                aria-expanded={anchor ? true : undefined}
                aria-label={`Sort: ${current.label}`}
                data-sort-menu={current.value}
                sx={{
                    ...tapTarget44,
                    gap: '2px',
                    pl: '8px',
                    pr: '4px',
                    borderRadius: '8px',
                    fontSize: '0.8125rem',
                    fontWeight: 500,
                    color: 'text.secondary',
                    '&:hover': { color: 'text.primary' },
                    '&:focus-visible': { outline: `2px solid ${g.ink}`, outlineOffset: 2 },
                }}
            >
                {current.label}
                <ExpandMore aria-hidden sx={{ fontSize: 18 }} />
            </ButtonBase>
            <Menu
                anchorEl={anchor}
                open={Boolean(anchor)}
                onClose={() => setAnchor(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                MenuListProps={{ 'aria-label': 'Sort notes by' }}
            >
                {SORT_OPTIONS.map((opt) => {
                    const on = opt.value === current.value;
                    return (
                        <MenuItem
                            key={opt.value}
                            selected={on}
                            aria-checked={on}
                            role="menuitemradio"
                            onClick={() => { setAnchor(null); onChange(opt.value); }}
                        >
                            <ListItemIcon sx={{ minWidth: 32 }}>
                                {on ? <Check fontSize="small" /> : null}
                            </ListItemIcon>
                            <ListItemText>{opt.menu}</ListItemText>
                        </MenuItem>
                    );
                })}
            </Menu>
        </>
    );
}

// The server's own sort names (gateway `notes(sort:)`). Sorting on the server
// means A–Z is A–Z of every note, not of the 200 newest (5.2).
const SERVER_SORT = {
    updated: 'updatedAt_desc',
    created: 'createdAt_desc',
    title: 'title_asc',
};

/**
 * A recency heading: a sentence-case label, a hairline, and the bucket's count.
 * An <h3> so the list has a real outline for screen-reader navigation.
 */
function GroupHeading({ label, count }) {
    const theme = useTheme();
    return (
        <Box
            sx={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                px: '8px',
                pt: '20px',
                pb: '4px',
            }}
        >
            <Typography
                component="h3"
                variant="h6"
                sx={{ color: 'text.secondary', m: 0, whiteSpace: 'nowrap' }}
            >
                {label}
            </Typography>
            <Box aria-hidden sx={{ flex: 1, height: '1px', bgcolor: theme.palette.divider }} />
            <Typography component="span" variant="caption" sx={{ color: 'text.secondary' }}>
                {count}
            </Typography>
        </Box>
    );
}

function RowList({ notes, dateField, tagContext, selection }) {
    const theme = useTheme();
    return notes.map((note, idx) => (
        <React.Fragment key={note.id || note._id}>
            {idx > 0 && <Divider sx={{ borderColor: theme.palette.divider, mx: '8px' }} />}
            <NoteRow note={note} dateField={dateField} tagContext={tagContext} {...rowSelectProps(selection, note)} />
        </React.Fragment>
    ));
}

// ─── NoteList ─────────────────────────────────────────────────────────────────

/**
 * `under` is the nested-tag view (TagNotesList): the tag and everything
 * beneath it, with each row naming the sub-tag it sits in. `tag` / `prefix`
 * are the older exact / raw-prefix filters, kept for any caller that wants them.
 *
 * Kind lists (KindNotesList, DOCS/NOTE_KINDS_SPEC.md): `notUnder` leaves
 * whole tag subtrees out (Notes, without the dailies, meetings and 1:1s);
 * `defaultSort` and `typeFilters={false}` shape a list of one kind, where
 * every note is the same type and the day it was written is what matters;
 * `noun` is what the count calls a row.
 */
function NoteList({ tag, prefix, under, notUnder, defaultSort = 'updated', typeFilters = true, noun = NOTE_NOUN, emptyTitle, emptyDescription }) {
    const theme = useTheme();
    const g = graphiteTokens(theme);
    // The Tags button is the phone's way to the tag tree. A tablet has the
    // rail's Tags item and a desktop the sidebar, so it is phone-only.
    const isPhone = usePhoneLayout();
    const listWidth = useListWidth();
    const [tagsOpen, setTagsOpen] = useState(false);
    const [typeFilter, setTypeFilter] = useState(null);
    const [sortBy, setSortBy] = useState(defaultSort);
    // Select mode (DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md U1): a different
    // tag's list is a different page, so the selection does not carry over.
    const selection = useNoteSelection({ resetKey: `${tag || ''}|${prefix || ''}|${under || ''}|${(notUnder || []).join(',')}` });

    // `notUnder` only when there is something to leave out, so every other
    // list asks exactly what it always did.
    const variables = { tag, prefix, under, ...(notUnder?.length ? { notUnder } : {}), type: typeFilter, sort: SERVER_SORT[sortBy], first: NOTE_PAGE_SIZE };
    const { loading: isLoadingList, error, data, refetch } = useQuery(GET_NOTES_PAGE, {
        variables,
        fetchPolicy: 'cache-and-network',
        // A powered-off box hangs instead of refusing: without a limit the
        // rows from the device never said they were a copy.
        context: { timeoutMs: 15000 },
    });

    // Pages after the first, fetched on "Show more". Kept here rather than
    // merged into the cached first page, so the cache's `notesPage` entries
    // stay exactly what each query asked for (and evict as before).
    const apollo = useContext(getApolloContext())?.client || null;
    const [more, setMore] = useState({ key: null, notes: [], cursor: null, hasMore: false, loading: false, error: null });
    const listKey = JSON.stringify(variables);
    // Until the server answers (and when it can't be reached), the list is
    // worked out from the rows this device kept: the same filter and order
    // the gateway applies (DOCS/OFFLINE_PLAN.md A5). Every row is there, so
    // there is nothing to page.
    const device = useDeviceLibrary();
    const devicePage = React.useMemo(
        () => (device?.rows ? { notes: localNotes(device.rows, JSON.parse(listKey)), nextCursor: null, hasMore: false } : null),
        [device, listKey]
    );
    const fromDevice = !data && Boolean(devicePage);
    const firstPage = data?.notesPage || devicePage || undefined;
    // A new filter, sort or a refreshed first page starts paging over.
    useEffect(() => {
        setMore({ key: listKey, notes: [], cursor: null, hasMore: false, loading: false, error: null });
    }, [listKey, firstPage]);

    const paged = more.key === listKey && more.notes.length > 0;
    // Pins, archives and deletes waiting to be sent (offline/noteActions.js).
    // The device's rows already carry them; the server's cached page does not.
    const waitingActions = React.useSyncExternalStore(onNoteActionsChanged, noteActionEntries, noteActionEntries);
    const lastWaitingActions = React.useRef(null);
    // While the list is re-read after they have gone out, the page in the
    // cache is still the old one: keep showing them applied until the new
    // page is in, or the sent notes flash back for a round trip.
    const [settlingActions, setSettlingActions] = useState(null);
    useEffect(() => {
        const some = waitingActions.some((entry) => entry.state !== 'parked');
        if (some) {
            lastWaitingActions.current = waitingActions;
        } else if (lastWaitingActions.current) {
            // They have gone out (or were taken back): show what the server has now.
            setSettlingActions(lastWaitingActions.current);
            lastWaitingActions.current = null;
            Promise.resolve(refetch()).catch(() => {}).finally(() => setSettlingActions(null));
        }
    }, [waitingActions, refetch]);
    const actionsToShow = settlingActions || waitingActions;
    const notes = React.useMemo(() => {
        const first = firstPage?.notes || [];
        const all = paged
            ? [...first, ...more.notes.filter((n) => !new Set(first.map((x) => x.id)).has(n.id))]
            : first;
        return fromDevice ? all : applyNoteActionsToRows(all, actionsToShow);
    }, [firstPage, more, paged, fromDevice, actionsToShow]);
    const nextCursor = paged ? more.cursor : firstPage?.nextCursor;
    const hasMore = Boolean(apollo) && Boolean(nextCursor) && (paged ? more.hasMore : Boolean(firstPage?.hasMore));

    const loadMore = async () => {
        if (!apollo || more.loading || !nextCursor) return;
        setMore((m) => ({ ...m, key: listKey, loading: true, error: null }));
        try {
            const { data: page } = await apollo.query({
                query: GET_NOTES_PAGE,
                variables: { ...variables, after: nextCursor },
                fetchPolicy: 'network-only',
            });
            const got = page?.notesPage;
            setMore((m) => (m.key !== listKey ? m : {
                ...m,
                notes: [...m.notes, ...(got?.notes || [])],
                cursor: got?.nextCursor || null,
                hasMore: Boolean(got?.hasMore),
                loading: false,
            }));
        } catch (err) {
            setMore((m) => ({ ...m, loading: false, error: err?.message || 'Could not load more notes.' }));
        }
    };

    // The server sorts — titles case-insensitively — so the list shows
    // exactly what came back, in that order (5.2).
    const sortedNotes = notes;

    // Pinned notes get their own group ABOVE everything else — the server
    // already sorts them first, so this is a client-side split, not a
    // resort. They are pulled out here so neither the date groups nor the
    // A–Z flat list repeat them below.
    const pinnedNotes = React.useMemo(() => sortedNotes.filter((n) => n.pinned), [sortedNotes]);
    const unpinnedNotes = React.useMemo(() => sortedNotes.filter((n) => !n.pinned), [sortedNotes]);

    // Recency groups apply to the two date sorts only; A–Z is one run.
    const dateField = sortBy === 'created' ? 'createdAt' : 'updatedAt';
    const groups = React.useMemo(
        () => (sortBy === 'title' ? null : groupByRecency(unpinnedNotes, { field: dateField })),
        [unpinnedNotes, sortBy, dateField]
    );

    if (isLoadingList && !firstPage) {
        return (
            <ListColumn sx={{ py: 2 }}>
                {[1, 2, 3, 4, 5, 6].map((i) => (
                    <Skeleton key={i} height={layout.rowHeight} sx={{ borderRadius: 1, mb: 0.5 }} variant="rounded" />
                ))}
            </ListColumn>
        );
    }

    // An error only replaces the list when there is no list to show.
    if (error && !firstPage) {
        return (
            <GeekErrorState
                sx={{ maxWidth: listWidth, mx: 'auto' }}
                error={error}
                onRetry={() => refetch()}
            />
        );
    }

    return (
        <ListColumn sx={{ py: { xs: '8px', sm: '16px' }, px: { xs: '8px', sm: 0 } }}>
            <WaitingNotes sx={{ mb: 1 }} />
            {/* The list could not be re-read: say it is a kept copy, and from when. */}
            {error ? (
                <GeekSyncStatus
                    data-list-behind
                    appName="NoteGeek"
                    what="your notes"
                    savedAt={fromDevice ? device?.readAt ?? undefined : undefined}
                    onRetry={() => refetch()}
                    sx={{ px: { xs: 1, sm: 0 } }}
                />
            ) : null}
            {/* ── Count, tags (phone), sort — or "N selected · Cancel" ── */}
            {selection.active ? <SelectingHeader selection={selection} /> : (
            <Box sx={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                mb: '4px',
                px: '4px',
            }}>
                <Typography variant="h6" component="h2" sx={{ color: 'text.secondary', m: 0, mr: 'auto' }}>
                    {notes.length}{hasMore ? '+' : ''} {notes.length === 1 && !hasMore ? noun[0] : noun[1]}
                </Typography>

                {notes.length > 0 && <SelectButton selection={selection} />}

                {isPhone && (
                    <ButtonBase
                        onClick={() => setTagsOpen(true)}
                        aria-haspopup="dialog"
                        sx={{
                            ...tapTarget44,
                            gap: '6px',
                            px: '8px',
                            borderRadius: '8px',
                            fontSize: '0.8125rem',
                            fontWeight: 500,
                            color: 'text.secondary',
                            '&:focus-visible': { outline: `2px solid ${g.ink}`, outlineOffset: 2 },
                        }}
                    >
                        <LocalOfferOutlined aria-hidden sx={{ fontSize: 16 }} />
                        Tags
                    </ButtonBase>
                )}

                <SortMenu value={sortBy} onChange={setSortBy} />
            </Box>
            )}

            {/* Type filter — one quiet row, scrolls sideways on a phone */}
            {typeFilters ? (
            <Box
                role="group"
                aria-label="Filter by type"
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '2px',
                    mb: '4px',
                    px: '2px',
                    overflowX: 'auto',
                    scrollbarWidth: 'none',
                    '&::-webkit-scrollbar': { display: 'none' },
                }}
            >
                {TYPE_FILTERS.map((type) => {
                    const isActive = typeFilter === type;
                    return (
                        <FilterChip
                            key={type || 'all'}
                            type={type}
                            active={isActive}
                            onClick={() => setTypeFilter(type && isActive ? null : type)}
                        />
                    );
                })}
            </Box>
            ) : null}

            {isPhone && (
                <GeekSheet open={tagsOpen} onClose={() => setTagsOpen(false)} title="Tags" snap="full" headerSx={TAGS_SHEET_HEADER_SX}>
                    <TagsPanel onNavigate={() => setTagsOpen(false)} />
                </GeekSheet>
            )}

            {/* The list — pinned first (its own group, never repeated below),
                then grouped by recency for date sorts, or flat for A–Z. */}
            {sortedNotes.length === 0 ? (
                <GeekEmptyState
                    title={emptyTitle || ((tag || under) ? 'No notes tagged here yet.' : 'No notes yet')}
                    description={emptyTitle ? emptyDescription : (!(tag || under) ? 'Create your first note to get started' : undefined)}
                />
            ) : (
                <>
                    {pinnedNotes.length > 0 && (
                        <Box component="section" aria-label="Pinned">
                            <GroupHeading label="Pinned" count={pinnedNotes.length} />
                            <RowList notes={pinnedNotes} dateField={dateField} tagContext={under} selection={selection} />
                        </Box>
                    )}
                    {groups ? (
                        groups.map((group) => (
                            <Box component="section" key={group.key} aria-label={group.label}>
                                <GroupHeading label={group.label} count={group.notes.length} />
                                <RowList notes={group.notes} dateField={dateField} tagContext={under} selection={selection} />
                            </Box>
                        ))
                    ) : unpinnedNotes.length > 0 ? (
                        <Box sx={{ pt: '8px' }}>
                            <RowList notes={unpinnedNotes} dateField={dateField} tagContext={under} selection={selection} />
                        </Box>
                    ) : null}
                </>
            )}

            {hasMore || more.error ? (
                <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', py: '16px' }}>
                    {more.error ? (
                        <Typography variant="body2" sx={{ color: 'error.main' }}>{more.error}</Typography>
                    ) : null}
                    <ButtonBase
                        onClick={loadMore}
                        disabled={more.loading}
                        data-load-more=""
                        sx={{
                            ...tapTarget44,
                            px: '16px',
                            borderRadius: '8px',
                            fontSize: '0.875rem',
                            fontWeight: 600,
                            color: 'text.primary',
                            border: `1px solid ${g.border}`,
                            '&:focus-visible': { outline: `2px solid ${g.ink}`, outlineOffset: 2 },
                        }}
                    >
                        {more.loading ? 'Loading…' : more.error ? 'Try again' : 'Show more notes'}
                    </ButtonBase>
                </Box>
            ) : null}

            <SelectionBar selection={selection} />
        </ListColumn>
    );
}

export default NoteList;
