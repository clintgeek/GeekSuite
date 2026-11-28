import { vi, describe, it, expect, beforeEach } from 'vitest';

// Mock the API module BEFORE importing the store
vi.mock('../../services/api', () => ({
    getNotesApi: vi.fn(),
    createNoteApi: vi.fn(),
    deleteNoteApi: vi.fn(),
    searchNotesApi: vi.fn(),
}));

import useNoteStore from '../../store/noteStore';
import {
    getNotesApi,
    createNoteApi,
    deleteNoteApi,
    searchNotesApi,
} from '../../services/api';

describe('useNoteStore', () => {
    // Initial state to reset to
    const initialState = useNoteStore.getState();

    beforeEach(() => {
        useNoteStore.setState(initialState, true);
        vi.clearAllMocks();
    });

    // =========================================================================
    // fetchNotes
    // =========================================================================
    describe('fetchNotes', () => {
        it('should set notes from paginated response on success', async () => {
            const mockNotes = [{ id: 1, title: 'Note 1' }];
            getNotesApi.mockResolvedValueOnce({ data: { notes: mockNotes, pagination: {} } });

            const promise = useNoteStore.getState().fetchNotes();

            expect(useNoteStore.getState().isLoadingList).toBe(true);
            await promise;

            const state = useNoteStore.getState();
            expect(state.isLoadingList).toBe(false);
            expect(state.notes).toEqual(mockNotes);
            expect(state.listError).toBeNull();
        });

        it('should fallback to parsing array response if not paginated', async () => {
            const mockNotes = [{ id: 1, title: 'Note 1' }];
            getNotesApi.mockResolvedValueOnce({ data: mockNotes });

            await useNoteStore.getState().fetchNotes();

            const state = useNoteStore.getState();
            expect(state.notes).toEqual(mockNotes);
        });

        it('should set listError on failure', async () => {
            getNotesApi.mockRejectedValueOnce({
                response: { data: { message: 'API Error' } }
            });

            await useNoteStore.getState().fetchNotes();

            const state = useNoteStore.getState();
            expect(state.isLoadingList).toBe(false);
            expect(state.listError).toBe('API Error');
            expect(state.notes).toEqual([]);
        });

        it('should guard against concurrent loading', async () => {
            getNotesApi.mockResolvedValueOnce({ data: [] });

            // Set loading state actively to simulate concurrent request
            useNoteStore.setState({ isLoadingList: true });

            await useNoteStore.getState().fetchNotes();

            expect(getNotesApi).not.toHaveBeenCalled();
        });
    });

    // =========================================================================
    // createNote
    // =========================================================================
    describe('createNote', () => {
        it('should return the new note on success', async () => {
            const newNote = { _id: '1', title: 'New' };
            createNoteApi.mockResolvedValueOnce({ data: newNote });

            const result = await useNoteStore.getState().createNote({ title: 'New' });

            const state = useNoteStore.getState();
            expect(result).toEqual(newNote);
            expect(state.selectedError).toBeNull();
        });

        it('should set selectedError on failure', async () => {
            createNoteApi.mockRejectedValueOnce({ response: { data: { message: 'Create failed' } } });

            const result = await useNoteStore.getState().createNote({ title: 'New' });

            const state = useNoteStore.getState();
            expect(result).toBeNull();
            expect(state.selectedError).toBe('Create failed');
        });
    });

    // =========================================================================
    // deleteNote
    // =========================================================================
    describe('deleteNote', () => {
        it('should drop the row — no unbounded refetch (review 3.5)', async () => {
            deleteNoteApi.mockResolvedValueOnce({});
            getNotesApi.mockClear();

            useNoteStore.setState({ notes: [{ id: '1' }, { id: '2' }], searchResults: [{ _id: '1' }] });

            const result = await useNoteStore.getState().deleteNote('1');

            const state = useNoteStore.getState();
            expect(result).toBe(true);
            expect(state.notes.map((n) => n.id)).toEqual(['2']);
            expect(state.searchResults).toEqual([]);
            // It used to call fetchNotes() with no filters: every note, every body.
            expect(getNotesApi).not.toHaveBeenCalled();
        });

        it('should set selectedError on failure', async () => {
            deleteNoteApi.mockRejectedValueOnce({ response: { data: { message: 'Delete failed' } } });

            const result = await useNoteStore.getState().deleteNote('1');

            const state = useNoteStore.getState();
            expect(result).toBe(false);
            expect(state.selectedError).toBe('Delete failed');
        });
    });

    // =========================================================================
    // searchNotes
    // =========================================================================
    describe('searchNotes', () => {
        it('should set searchResults on success', async () => {
            const results = [{ _id: '1', title: 'Found' }];
            searchNotesApi.mockResolvedValueOnce({ data: results });

            await useNoteStore.getState().searchNotes('query');

            const state = useNoteStore.getState();
            expect(state.searchResults).toEqual(results);
            expect(state.isSearching).toBe(false);
            expect(state.searchError).toBeNull();
        });

        it('should set searchError on failure', async () => {
            searchNotesApi.mockRejectedValueOnce(new Error('Search failed'));

            await useNoteStore.getState().searchNotes('query');

            const state = useNoteStore.getState();
            expect(state.searchResults).toEqual([]);
            expect(state.isSearching).toBe(false);
            expect(state.searchError).toBe('Search failed');
        });
    });

    // =========================================================================
    // Helper Actions
    // =========================================================================
    describe('Helpers (clearNotes, clearSearchResults)', () => {
        it('clearNotes should reset all state', () => {
            useNoteStore.setState({
                notes: [{ _id: '1' }],
                isLoadingList: true,
                listError: 'error',
                searchResults: [{}],
            });

            useNoteStore.getState().clearNotes();

            expect(useNoteStore.getState()).toEqual(expect.objectContaining(initialState));
        });

        it('clearSearchResults should clear search state', () => {
            useNoteStore.setState({ searchResults: [{}], searchError: 'error' });

            useNoteStore.getState().clearSearchResults();

            expect(useNoteStore.getState().searchResults).toEqual([]);
            expect(useNoteStore.getState().searchError).toBeNull();
        });
    });
});
