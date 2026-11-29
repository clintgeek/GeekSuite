import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MockedProvider } from '@apollo/client/testing';
import ThemeModeProvider from '../../../theme/ThemeModeProvider';
import MarkdownEditor from '../../../components/editors/MarkdownEditor';

const AllProviders = ({ children, mocks = [] }) => (
    <MockedProvider mocks={mocks}>
        <ThemeModeProvider>
                <MemoryRouter>{children}</MemoryRouter>
        </ThemeModeProvider>
    </MockedProvider>
);

// Mock window.matchMedia for MUI
Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(query => ({
        matches: false, // Default to mobile in this mock if we don't override
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
    })),
});

describe('MarkdownEditor', () => {
    let mockSetContent;

    beforeEach(() => {
        mockSetContent = vi.fn();
        vi.clearAllMocks();
    });

    it('renders editor by default when not readOnly', () => {
        render(<MarkdownEditor content="# Hello" setContent={mockSetContent} />, { wrapper: AllProviders });
        const textbox = screen.getByPlaceholderText('Start writing…');
        expect(textbox).toBeInTheDocument();
        expect(textbox).toHaveValue('# Hello');
    });

    it('renders preview by default when readOnly', () => {
        render(<MarkdownEditor content="# Read Only Header" readOnly={true} setContent={mockSetContent} />, { wrapper: AllProviders });
        expect(screen.queryByPlaceholderText('Start writing…')).not.toBeInTheDocument();
        expect(screen.getByText('Read Only Header')).toBeInTheDocument();
        expect(screen.queryByLabelText('edit mode')).not.toBeInTheDocument();
    });

    it('calls setContent when typing', () => {
        render(<MarkdownEditor content="" setContent={mockSetContent} />, { wrapper: AllProviders });
        const textbox = screen.getByPlaceholderText('Start writing…');
        fireEvent.change(textbox, { target: { value: 'New text' } });
        expect(mockSetContent).toHaveBeenCalledWith('New text');
    });

    it('can toggle to preview mode', () => {
        render(<MarkdownEditor content="**Bold text**" setContent={mockSetContent} />, { wrapper: AllProviders });
        expect(screen.getByPlaceholderText('Start writing…')).toBeInTheDocument();

        const previewToggle = screen.getByLabelText('preview mode');
        fireEvent.click(previewToggle);

        expect(screen.queryByPlaceholderText('Start writing…')).not.toBeInTheDocument();
        expect(screen.getByText('Bold text')).toBeInTheDocument();
    });

    it('disables input when isLoading', () => {
        render(<MarkdownEditor content="" isLoading={true} setContent={mockSetContent} />, { wrapper: AllProviders });
        const textbox = screen.getByPlaceholderText('Start writing…');
        expect(textbox).toBeDisabled();
    });

    it('Bold wraps the selected words in the textarea', () => {
        render(<MarkdownEditor content="a word here" setContent={mockSetContent} />, { wrapper: AllProviders });
        const textbox = screen.getByPlaceholderText('Start writing…');
        textbox.focus();
        textbox.setSelectionRange(2, 6);
        fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
        expect(mockSetContent).toHaveBeenCalledWith('a **word** here');
    });

    it('Checklist turns the caret line into a task', () => {
        render(<MarkdownEditor content={'milk\neggs'} setContent={mockSetContent} />, { wrapper: AllProviders });
        const textbox = screen.getByPlaceholderText('Start writing…');
        textbox.focus();
        textbox.setSelectionRange(6, 6);
        fireEvent.click(screen.getByRole('button', { name: 'Checklist' }));
        expect(mockSetContent).toHaveBeenCalledWith('milk\n- [ ] eggs');
    });

    it('hides the formatting buttons in preview, where there is nothing to format', () => {
        render(<MarkdownEditor content="x" setContent={mockSetContent} />, { wrapper: AllProviders });
        expect(screen.getByRole('button', { name: 'Bold' })).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText('preview mode'));
        expect(screen.queryByRole('button', { name: 'Bold' })).not.toBeInTheDocument();
    });

    // Overnight 2026-11-29: where the caret starts, and no third view.
    describe('where writing starts', () => {
        it('puts no caret anywhere by default (an opened note is not grabbed)', () => {
            render(<MarkdownEditor content="Some text" setContent={mockSetContent} />, { wrapper: AllProviders });
            expect(screen.getByRole('textbox', { name: 'Note body' })).not.toHaveFocus();
        });

        it('autoFocus: the caret is in the body, at the end', () => {
            render(<MarkdownEditor content="Some text" setContent={mockSetContent} autoFocus />, { wrapper: AllProviders });
            const body = screen.getByRole('textbox', { name: 'Note body' });
            expect(body).toHaveFocus();
            expect(body.selectionStart).toBe('Some text'.length);
        });

        it('initialCaret: the caret is at that character', () => {
            render(<MarkdownEditor content={'## Roadmap\n\nDraft agenda'} setContent={mockSetContent} initialCaret={5} />, { wrapper: AllProviders });
            const body = screen.getByRole('textbox', { name: 'Note body' });
            expect(body).toHaveFocus();
            expect(body.selectionStart).toBe(5);
            expect(body.selectionEnd).toBe(5);
        });

        it('never focuses a read-only note', () => {
            render(<MarkdownEditor content="x" setContent={mockSetContent} readOnly autoFocus />, { wrapper: AllProviders });
            expect(document.activeElement).toBe(document.body);
        });
    });

    it('offers Edit and Preview, and no Split', () => {
        render(<MarkdownEditor content="x" setContent={mockSetContent} />, { wrapper: AllProviders });
        expect(screen.getByLabelText('edit mode')).toBeInTheDocument();
        expect(screen.getByLabelText('preview mode')).toBeInTheDocument();
        expect(screen.queryByLabelText('split mode')).not.toBeInTheDocument();
    });
});
