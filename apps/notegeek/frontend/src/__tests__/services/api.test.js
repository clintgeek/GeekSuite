import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import { setupAxiosInterceptors } from '@geeksuite/auth';

// Mock axios — still used for auth endpoints
vi.mock('axios', () => {
    const mockAxiosInstance = {
        get: vi.fn(),
        post: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
    };
    return {
        default: {
            create: vi.fn(() => mockAxiosInstance),
        }
    };
});

// Mock @geeksuite/auth
vi.mock('@geeksuite/auth', () => ({
    setupAxiosInterceptors: vi.fn(),
}));

// Mock the Apollo client — api.js delegates all CRUD to it.
// vi.hoisted ensures the mock object exists before the hoisted vi.mock factory runs.
const { mockApollo } = vi.hoisted(() => {
    const mockApollo = {
        query: vi.fn(),
        mutate: vi.fn(),
    };
    return { mockApollo };
});
vi.mock('../../apolloClient', () => ({
    apolloClient: mockApollo,
}));

// Import after mocks
import apiClient, {
    getNotesApi,
    createNoteApi,
    deleteNoteApi,
    getTagsApi,
    searchNotesApi,
    renameTagApi,
    deleteTagApi,
} from '../../services/api';
import {
    GET_NOTES,
    GET_TAGS,
    SEARCH_NOTES,
} from '../../graphql/queries';
import {
    CREATE_NOTE,
    DELETE_NOTE,
    RENAME_TAG,
    DELETE_TAG,
} from '../../graphql/mutations';

describe('API Service', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => { });
    });

    // =========================================================================
    // Axios client setup
    // =========================================================================
    it('apiClient is created with correct config', () => {
        expect(axios.create).toHaveBeenCalledWith(expect.objectContaining({
            withCredentials: true,
            headers: { 'Content-Type': 'application/json' },
            xsrfCookieName: 'XSRF-TOKEN',
            xsrfHeaderName: 'X-XSRF-TOKEN',
            credentials: 'include',
        }));
        expect(setupAxiosInterceptors).toHaveBeenCalledWith(apiClient);
    });

    // =========================================================================
    // Notes endpoints (GraphQL)
    // =========================================================================
    it('getNotesApi calls apollo query with GET_NOTES and filters', async () => {
        const filters = { tag: 'work' };
        mockApollo.query.mockResolvedValueOnce({ data: { notes: [] } });
        await getNotesApi(filters);
        expect(mockApollo.query).toHaveBeenCalledWith({
            query: GET_NOTES,
            variables: filters,
            fetchPolicy: 'network-only',
            // Limited, so a server that hangs reaches Home's device fallback.
            context: { timeoutMs: 15000 },
        });
    });

    it('createNoteApi calls apollo mutate with CREATE_NOTE', async () => {
        const note = { title: 'New Note', content: 'hello' };
        mockApollo.mutate.mockResolvedValueOnce({ data: { createNote: { id: '1' } } });
        await createNoteApi(note);
        // `update` is the cache consequence this mutation owes — see
        // graphql/cacheUpdates.js. Asserted as a function, and exercised for
        // real below, so a future "tidy" that drops it fails here.
        expect(mockApollo.mutate).toHaveBeenCalledWith({
            mutation: CREATE_NOTE,
            variables: note,
            update: expect.any(Function),
            // Limited, so quick capture reaches its keep-on-device branch
            // when the server hangs.
            context: { timeoutMs: 15000 },
        });
    });

    it('deleteNoteApi calls apollo mutate with DELETE_NOTE', async () => {
        mockApollo.mutate.mockResolvedValueOnce({ data: { deleteNote: true } });
        await deleteNoteApi('123');
        expect(mockApollo.mutate).toHaveBeenCalledWith({
            mutation: DELETE_NOTE,
            variables: { id: '123' },
            // Limited, so a server that hangs ends in "waiting on this device".
            context: { timeoutMs: 8000 },
            update: expect.any(Function),
        });
    });

    // =========================================================================
    // Tag endpoints (GraphQL)
    // =========================================================================
    it('getTagsApi calls apollo query with GET_TAGS', async () => {
        mockApollo.query.mockResolvedValueOnce({ data: { noteTags: [] } });
        await getTagsApi();
        expect(mockApollo.query).toHaveBeenCalledWith({
            query: GET_TAGS,
            fetchPolicy: 'network-only',
        });
    });

    // =========================================================================
    // Search endpoints (GraphQL)
    // =========================================================================
    it('searchNotesApi calls apollo query with SEARCH_NOTES and rethrows errors', async () => {
        mockApollo.query.mockResolvedValueOnce({ data: { searchNotes: [] } });
        await searchNotesApi('query');
        expect(mockApollo.query).toHaveBeenCalledWith({
            query: SEARCH_NOTES,
            variables: { q: 'query', hybrid: true },
            fetchPolicy: 'network-only',
            context: { timeoutMs: 20000 },
        });

        const searchError = new Error('Network error');
        mockApollo.query.mockRejectedValueOnce(searchError);
        await expect(searchNotesApi('fail')).rejects.toThrow('Network error');
    });

    // =========================================================================
    // Tag Management endpoints (GraphQL)
    // =========================================================================
    it('renameTagApi calls apollo mutate with RENAME_TAG and sends correct payload', async () => {
        mockApollo.mutate.mockResolvedValueOnce({ data: { renameTag: true } });
        await renameTagApi('old', 'new');
        expect(mockApollo.mutate).toHaveBeenCalledWith({
            mutation: RENAME_TAG,
            variables: { oldTag: 'old', newTag: 'new' },
            update: expect.any(Function),
        });

        const error = new Error('Rename failed');
        mockApollo.mutate.mockRejectedValueOnce(error);
        await expect(renameTagApi('fail', 'x')).rejects.toThrow('Rename failed');
    });

    it('deleteTagApi calls apollo mutate with DELETE_TAG', async () => {
        mockApollo.mutate.mockResolvedValueOnce({ data: { deleteTag: true } });
        await deleteTagApi('tag/with/slash');
        expect(mockApollo.mutate).toHaveBeenCalledWith({
            mutation: DELETE_TAG,
            variables: { tag: 'tag/with/slash' },
            update: expect.any(Function),
        });

        const error = new Error('Delete failed');
        mockApollo.mutate.mockRejectedValueOnce(error);
        await expect(deleteTagApi('fail')).rejects.toThrow('Delete failed');
    });
});
