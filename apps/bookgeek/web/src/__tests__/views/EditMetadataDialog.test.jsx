import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EditMetadataDialog from '../../views/detail/EditMetadataDialog';
import { renderWithProviders } from '../testUtils';

function props(over = {}) {
  return {
    open: true,
    editDraft: { title: 'Lock In', authors: 'John Scalzi', description: '', myTags: '' },
    editError: null,
    editSaving: false,
    setEditDraft: vi.fn(),
    handleSaveEditForSelectedBook: vi.fn(),
    cancelEditForSelectedBook: vi.fn(),
    ...over,
  };
}

const DRAFT_BUTTON = { name: /Draft description & tags/i };

describe('EditMetadataDialog — the metadata draft button', () => {
  it('is absent entirely when the Library assistant switch is off', () => {
    renderWithProviders(<EditMetadataDialog {...props()} />);
    expect(screen.queryByRole('button', DRAFT_BUTTON)).not.toBeInTheDocument();
  });

  it('appears when the switch is on and asks App for a draft', async () => {
    const handleDraftMetadata = vi.fn();
    renderWithProviders(
      <EditMetadataDialog {...props({ metadataDraftEnabled: true, handleDraftMetadata })} />
    );
    await userEvent.click(screen.getByRole('button', DRAFT_BUTTON));
    expect(handleDraftMetadata).toHaveBeenCalledTimes(1);
  });

  it('marks a drafted result AI-drafted and says to review it before saving', () => {
    renderWithProviders(
      <EditMetadataDialog
        {...props({
          metadataDraftEnabled: true,
          metadataDraftProvenance: { source: 'model', model: 'llama-3.1-8b' },
        })}
      />
    );
    expect(screen.getByText('AI-drafted')).toBeInTheDocument();
    expect(
      screen.getByText('AI-drafted by llama-3.1-8b — review before saving')
    ).toBeInTheDocument();
  });

  it('says plainly when no model was consulted', () => {
    renderWithProviders(
      <EditMetadataDialog
        {...props({
          metadataDraftEnabled: true,
          metadataDraftProvenance: { source: 'fallback', reason: 'unavailable' },
        })}
      />
    );
    expect(
      screen.getByText("No model — tags from this author's other books, no description")
    ).toBeInTheDocument();
  });

  it('reports a failed draft inline and leaves the form usable', () => {
    renderWithProviders(
      <EditMetadataDialog
        {...props({ metadataDraftEnabled: true, metadataDraftError: 'aiGeek did not answer.' })}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('aiGeek did not answer.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('does not ask twice while a draft is in flight', () => {
    renderWithProviders(
      <EditMetadataDialog {...props({ metadataDraftEnabled: true, metadataDraftLoading: true })} />
    );
    expect(screen.getByRole('button', { name: /Drafting…/ })).toBeDisabled();
  });

  it('edits the Description field, which the ordinary Save writes', async () => {
    const setEditDraft = vi.fn();
    renderWithProviders(<EditMetadataDialog {...props({ setEditDraft })} />);
    const field = screen.getByLabelText('Description');
    await userEvent.type(field, 'A');
    expect(setEditDraft).toHaveBeenCalled();
  });
});

describe('EditMetadataDialog — tags (DOCS/TAGS.md §4)', () => {
  it('edits the reader’s own tags, never the imported ones', async () => {
    const setEditDraft = vi.fn();
    renderWithProviders(<EditMetadataDialog {...props({ setEditDraft, editDraft: { title: 'Lock In', myTags: 'Beach read' } })} />);
    const field = screen.getByRole('textbox', { name: 'My tags' });
    expect(field).toHaveValue('Beach read');
    expect(screen.queryByRole('textbox', { name: /^Tags/ })).not.toBeInTheDocument();
    await userEvent.type(field, 'x');
    // The field writes `myTags` in the draft (the value is read from the
    // controlled input, which this stub never updates) and never `tags`.
    const next = setEditDraft.mock.calls.at(-1)[0]({ title: 'Lock In', myTags: 'Beach read' });
    expect(next).toHaveProperty('myTags');
    expect(next).not.toHaveProperty('tags');
  });
});

describe('EditMetadataDialog — what the stars mean', () => {
  it('names the current rating in the shared words', () => {
    renderWithProviders(<EditMetadataDialog {...props({ editDraft: { ...props().editDraft, rating: '2' } })} />);
    expect(screen.getByText('2 of 5 — Meh', { selector: '[aria-live]' })).toBeInTheDocument();
  });

  it('says "Not rated" with no rating, and labels each star for a screen reader', () => {
    renderWithProviders(<EditMetadataDialog {...props()} />);
    expect(screen.getByText('Not rated', { selector: '[aria-live]' })).toBeInTheDocument();
    expect(screen.getByLabelText('5 of 5 — LOVED IT!')).toBeInTheDocument();
  });
});

describe('EditMetadataDialog — yours first, the shared book after (overnight 2026-11-29)', () => {
  it('puts rating, review, last read and my tags under "Just for you", ahead of the shared fields', () => {
    renderWithProviders(<EditMetadataDialog {...props()} />);
    const yours = screen.getByRole('heading', { name: 'Just for you' });
    const book = screen.getByRole('heading', { name: 'About the book' });
    const review = screen.getByLabelText('Review');
    const isbn = screen.getByLabelText('ISBN');
    const before = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(yours, review)).toBe(true);
    expect(before(review, book)).toBe(true);
    expect(before(screen.getByLabelText('My tags'), book)).toBe(true);
    expect(before(screen.getByLabelText('Last read'), book)).toBe(true);
    expect(before(book, isbn)).toBe(true);
    expect(before(book, screen.getByLabelText('Title'))).toBe(true);
  });
});
