import { create } from 'zustand';
import { deviceLibraryWhenRead } from '../offline/deviceLibrary.js';
import { localNotes } from '../offline/noteLibrary.js';
import { searchDevice } from '../offline/noteSearch.js';
import { runOrQueue } from '../offline/noteActions.js';
import { currentSavedCopy } from '../offline/savedCopy.js';
import { reachability } from '@geeksuite/offline';
// Import all needed API functions
import {
    getNotesApi,
    createNoteApi,
    deleteNoteApi,
    searchNotesApi
} from '../services/api';

/** How long a search waits for the server before the device answers meanwhile. */
export const DEVICE_SEARCH_AFTER_MS = 2500;

const useNoteStore = create((set, get) => {
    // Monotonic id for search requests — only the newest one may write.
    let searchSeq = 0;
    // The last query searched, so a list-membership change (archive /
    // restore) can re-run it. Cleared with the results.
    let lastSearchQuery = '';
    // ...and the tag it was limited to (a person's 1:1s), if any.
    let lastSearchUnder = null;
    // The filters Home last listed with, for the same reason.
    let lastListFilters = null;

    return {
        notes: [],         // List of notes (metadata mainly)
        isLoadingList: false,
        listError: null,
        // When the rows on Home are the device's copy: the time it was read (ms). Null when they are the server's.
        listFromDevice: null,
        // The last create/delete failure, read by the toasts that report it.
        selectedError: null,
        // The last delete, when it is waiting on the device rather than done: { id, seq }.
        queuedDelete: null,
        searchResults: [],
        isSearching: false,
        searchError: null,
        // When the results are word matches from the device's copy: the time it was read (ms). Null when they are the server's.
        searchFromDevice: null,

        // Action to clear all notes state (used during logout)
        clearNotes: () => {
            lastSearchQuery = '';
            lastListFilters = null;
            // Reset all note-related state
            set({
                notes: [],
                isLoadingList: false,
                listError: null,
                selectedError: null,
                searchResults: [],
                isSearching: false,
                searchError: null,
                searchFromDevice: null,
            });
        },

        // Action to fetch notes list
        fetchNotes: async (filters = {}) => {
            if (get().isLoadingList) return;
            lastListFilters = filters;
            set({ isLoadingList: true, listError: null });
            // Nothing on screen yet: draw the rows this device kept while the
            // server is asked, so a server that hangs is not a page of
            // skeletons. Its answer replaces them; `listFromDevice` (the line
            // that says they are a copy) is set only if it fails.
            let answered = false;
            if (get().notes.length === 0) {
                deviceLibraryWhenRead().then((device) => {
                    if (answered || !device?.rows || get().notes.length > 0) return;
                    set({ notes: localNotes(device.rows, filters) });
                }).catch(() => {});
            }
            try {
                const response = await getNotesApi(filters);
                answered = true;
                // Handle new paginated response format
                const data = response.data;
                if (data.notes && data.pagination) {
                    set({ notes: data.notes, isLoadingList: false, listFromDevice: null });
                } else {
                    // Fallback for old response format
                    set({ notes: Array.isArray(data) ? data : [], isLoadingList: false, listFromDevice: null });
                }
            } catch (error) {
                // The server can't be reached: the rows this device kept are
                // the list (DOCS/OFFLINE_PLAN.md A5). `listFromDevice` is
                // when they were read, for the line that says so.
                answered = true;
                const device = await deviceLibraryWhenRead();
                if (device?.rows) {
                    set({ notes: localNotes(device.rows, filters), isLoadingList: false, listFromDevice: device.readAt ?? null });
                    return;
                }
                const errorMessage = error.response?.data?.message || 'Failed to fetch notes';
                set({ listError: errorMessage, isLoadingList: false });
            }
        },

        // Action to create a note
        createNote: async (noteData) => {
            set({ selectedError: null });
            try {
                const response = await createNoteApi(noteData);
                return response.data; // Return created note
            } catch (error) {
                const errorMessage = error.response?.data?.message || 'Failed to create note';
                set({ selectedError: errorMessage });
                return null;
            }
        },

        // Action to delete a note — a soft delete since C4: it waits in
        // Recently deleted for 30 days, and the toast offers Undo.
        deleteNote: async (noteId) => {
            set({ selectedError: null });
            try {
                // With the server unreachable the delete waits on the device
                // and is sent later (offline/noteActions.js); the row goes now.
                const result = await runOrQueue(null, {
                    send: () => deleteNoteApi(noteId),
                    entry: {
                        op: 'deleteNote', vars: { id: noteId },
                        label: get().notes.find((n) => String(n.id || n._id) === String(noteId))?.title || null,
                    },
                });
                set({ queuedDelete: result.queued ? { id: noteId, seq: result.seq } : null });
                // Drop the row where it is shown. This used to call
                // `fetchNotes()` with NO filters — an unbounded refetch of
                // every note, bodies included, on every delete (3.5).
                get().dropNotes([noteId]);
                return true; // Indicate success
            } catch (error) {
                 const errorMessage = error.response?.data?.message || 'Failed to delete note';
                set({ selectedError: errorMessage });
                return false;
            }
        },

        /**
         * Search, with the newest request winning.
         *
         * Two overlapping `network-only` searches resolve in whatever order
         * the network gives them, and this used to write both — so results for
         * "ab" could land on top of results for "abc" and stay there. The
         * sequence number makes a stale response a no-op.
         */
        searchNotes: async (query, under = null) => {
            const seq = ++searchSeq;
            lastSearchQuery = query;
            lastSearchUnder = under;
            set({ isSearching: true, searchError: null });
            // The server can't be reached: word matches from the notes this
            // device kept (DOCS/OFFLINE_PLAN.md A5). Resolves false when the
            // device has no library, or a newer search has started.
            const fromDevice = async () => {
                const device = await deviceLibraryWhenRead();
                if (seq !== searchSeq || !device?.rows) return false;
                const results = await searchDevice({ copy: currentSavedCopy(), library: device, q: query, under });
                if (seq !== searchSeq) return false;
                set({ searchResults: results, isSearching: false, searchError: null, searchFromDevice: device.readAt ?? 0 });
                return true;
            };
            // Already known to be down: answer from the device at once. A
            // powered-off box does not refuse, it hangs until the timeout,
            // and each search would wait that long before falling back.
            const knownDown = reachability.get() === false
                || (typeof navigator !== 'undefined' && navigator.onLine === false);
            let shown = false;
            let answered = false;
            if (knownDown) shown = await fromDevice().catch(() => false);
            if (seq !== searchSeq) return;
            // Not known to be down, and no answer yet: after
            // DEVICE_SEARCH_AFTER_MS the device answers while the server is
            // still asked. (The first search against a box that hangs sat on
            // "Searching…" for good: browser check 2026-11-30.)
            const waiting = shown ? null : setTimeout(() => {
                if (answered || seq !== searchSeq) return;
                fromDevice().then((ok) => { if (ok) shown = true; }).catch(() => {});
            }, DEVICE_SEARCH_AFTER_MS);
            try {
                const response = under ? await searchNotesApi(query, under) : await searchNotesApi(query);
                answered = true;
                clearTimeout(waiting);
                if (seq !== searchSeq) return;
                set({ searchResults: response.data, isSearching: false, searchFromDevice: null });
            } catch (error) {
                answered = true;
                clearTimeout(waiting);
                if (seq !== searchSeq || shown) return;
                if (await fromDevice().catch(() => false)) return;
                if (seq !== searchSeq) return;
                set({
                    searchError: error.message || 'Failed to search notes',
                    isSearching: false
                });
            }
        },

        clearSearchResults: () => {
            // Bump the sequence so a search still in flight cannot land after
            // the user has cleared the box.
            searchSeq += 1;
            lastSearchQuery = '';
            set({ searchResults: [], searchError: null, isSearching: false, searchFromDevice: null });
        },

        /**
         * Notes left every list (archived — spec COMPOSE_MANY_AND_ARCHIVE
         * U8). Home and search read this store rather than an Apollo watcher,
         * so the Apollo eviction alone would leave them on screen here.
         */
        dropNotes: (ids) => {
            const gone = new Set((ids || []).map(String));
            if (!gone.size) return;
            const keep = (n) => !gone.has(String(n.id || n._id));
            set({
                notes: get().notes.filter(keep),
                searchResults: get().searchResults.filter(keep),
            });
        },

        /**
         * Notes came back (restored): re-read what this store last showed.
         * Only what was actually loaded — a store nobody has used stays idle.
         */
        refreshLists: () => {
            if (lastListFilters) get().fetchNotes(lastListFilters);
            if (lastSearchQuery) get().searchNotes(lastSearchQuery, lastSearchUnder);
        }
    };
});

export default useNoteStore;