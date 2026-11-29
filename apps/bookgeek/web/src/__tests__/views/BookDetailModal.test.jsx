import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BookDetailModal from '../../views/BookDetailModal';
import { BOOKS, SHELVES } from '../fixtures';
import { mockMatchMediaMatches, renderWithProviders } from '../testUtils';

const book = BOOKS[0]; // "Lock In" — reading, 42%, has an epub file, rated 4

function baseProps(overrides = {}) {
  return {
    basketBookIds: [],
    beginEditForSelectedBook: vi.fn(),
    cancelEditForSelectedBook: vi.fn(),
    closeBookModal: vi.fn(),
    convertingFormat: null,
    coverApplyLoadingId: null,
    coverDeleteLoading: false,
    coverSearchError: null,
    coverSearchLoading: false,
    coverSearchQuery: '',
    coverSearchResults: [],
    coverUploadFile: null,
    coverUploadLoading: false,
    deleteConfirmOpen: false,
    deleteError: null,
    deleteIncludeFiles: false,
    deleteLoading: false,
    downloadOpen: false,
    editDraft: {},
    editError: null,
    editMode: false,
    editSaving: false,
    enrichError: null,
    enrichLoading: false,
    enrichSummary: null,
    handleApplyCoverCandidate: vi.fn(),
    handleCoverFileChange: vi.fn(),
    handleDeleteCoverForSelectedBook: vi.fn(),
    handleDeleteSelectedBook: vi.fn(),
    handleDownload: vi.fn(),
    handleEnrichSelectedBook: vi.fn(),
    handleSaveEditForSelectedBook: vi.fn(),
    handleSearchCoversForSelectedBook: vi.fn(),
    handleSendToKindle: vi.fn(),
    handleUpdateProgress: vi.fn(),
    handleUpdateShelf: vi.fn(),
    handleUploadBookFile: vi.fn(),
    handleUploadCoverForSelectedBook: vi.fn(),
    handleUploadFileChange: vi.fn(),
    progressDraft: 42,
    progressError: null,
    progressSavingId: null,
    scheduleProgressCommit: vi.fn(),
    selectedBook: book,
    sendToKindleError: null,
    sendToKindleLoading: false,
    sendToKindleStatus: null,
    setCoverSearchQuery: vi.fn(),
    setDeleteConfirmOpen: vi.fn(),
    setDeleteError: vi.fn(),
    setDeleteIncludeFiles: vi.fn(),
    setDownloadOpen: vi.fn(),
    setEditDraft: vi.fn(),
    setProgressDraft: vi.fn(),
    setReaderError: vi.fn(),
    setReaderOpen: vi.fn(),
    setShowCoverTools: vi.fn(),
    shelfSavingId: null,
    shelves: SHELVES,
    showCoverTools: false,
    toggleBasket: vi.fn(),
    uploadError: null,
    uploadFile: null,
    uploadLoading: false,
    uploadMessage: null,
    ...overrides,
  };
}

describe('BookDetailModal', () => {
  it('renders nothing with no selected book', () => {
    const { container } = renderWithProviders(<BookDetailModal {...baseProps({ selectedBook: null })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the hero: title, authors, rating, page count, year and shelf', () => {
    renderWithProviders(<BookDetailModal {...baseProps()} />);
    // GeekSheet's dialog-mode header carries the same accessible name (an
    // offscreen h3 wrapped in MUI's own DialogTitle h2) as DetailHero's own
    // visible heading — scope to the scrolling body to get DetailHero's.
    const body = document.querySelector('[data-geek-sheet="body"]');
    expect(within(body).getByRole('heading', { name: 'Lock In' })).toBeInTheDocument();
    expect(screen.getByText('John Scalzi')).toBeInTheDocument();
    expect(screen.getByText('★★★★☆')).toBeInTheDocument();
    expect(screen.getByText('336 pp')).toBeInTheDocument();
    expect(screen.getByText('2014')).toBeInTheDocument();
    expect(screen.getByText('Reading')).toBeInTheDocument();
  });

  it('shows the canonical tags and My tags; the raw tags sit behind "Source tags" (DOCS/TAGS.md §5)', async () => {
    const tagged = { ...book, tags: ['science fiction', 'Must Read', 'AUTO'], libraryTags: ['Sci-fi', 'Mystery'], unsortedTags: ['Must Read'], myTags: ['Beach read'] };
    renderWithProviders(<BookDetailModal {...baseProps({ selectedBook: tagged })} />);
    const canonical = screen.getByRole('region', { name: 'Tags' });
    expect(within(canonical).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Sci-fi', 'Mystery']);
    expect(within(screen.getByRole('region', { name: 'My tags' })).getByText('Beach read')).toBeInTheDocument();
    // The raw tags are folded, not gone.
    const toggle = screen.getByRole('button', { name: /Source tags/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/science fiction · Must Read · AUTO/)).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('science fiction · Must Read · AUTO')).toBeInTheDocument();
  });

  it('a manga leads with Download of the stored file, and has no Read or Send', async () => {
    const user = userEvent.setup();
    const manga = {
      ...book,
      title: 'Death Note Vol 3',
      tags: ['Manga', 'Thriller'],
      files: [{ format: 'EPUB', path: 'uploads/b9/death-note-3.epub', size: 37378720 }],
    };
    const props = baseProps({ selectedBook: manga });
    renderWithProviders(<BookDetailModal {...props} />);
    expect(screen.queryByRole('button', { name: 'Read' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'To Kindle' })).not.toBeInTheDocument();
    expect(screen.queryByText(/No EPUB yet/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download EPUB' }));
    expect(props.handleDownload).toHaveBeenCalledWith(manga, 'epub', { direct: true });
  });

  it('a comic archive downloads as the archive; with no file the button is off', () => {
    const cbz = { ...book, tags: [], files: [{ format: 'CBZ', path: 'uploads/b9/v1.cbz', size: 1 }] };
    const { rerender } = renderWithProviders(<BookDetailModal {...baseProps({ selectedBook: cbz })} />);
    expect(screen.getByRole('button', { name: 'Download CBZ' })).toBeEnabled();
    rerender(<BookDetailModal {...baseProps({ selectedBook: { ...book, tags: ['Manga'], files: [] } })} />);
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
    expect(screen.getByText(/No file yet/)).toBeInTheDocument();
  });

  it('an ordinary book keeps Read and To Kindle, and has no Download button', () => {
    renderWithProviders(<BookDetailModal {...baseProps()} />);
    expect(screen.getByRole('button', { name: 'Read' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'To Kindle' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
  });

  it('enables Read when the book has an epub file', () => {
    renderWithProviders(<BookDetailModal {...baseProps()} />);
    // Exact name, not a substring match — the description's own "Read more"
    // toggle button would otherwise also match.
    expect(screen.getByRole('button', { name: 'Read' })).toBeEnabled();
  });

  it('disables Read when the book has no epub file', () => {
    const noEpub = { ...book, files: [] };
    renderWithProviders(<BookDetailModal {...baseProps({ selectedBook: noEpub })} />);
    expect(screen.getByRole('button', { name: 'Read' })).toBeDisabled();
  });

  it('commits the progress slider on change, via scheduleProgressCommit and handleUpdateProgress', () => {
    const setProgressDraft = vi.fn();
    const scheduleProgressCommit = vi.fn();
    const handleUpdateProgress = vi.fn();
    renderWithProviders(
      <BookDetailModal
        {...baseProps({ progressDraft: 42, setProgressDraft, scheduleProgressCommit, handleUpdateProgress })}
      />
    );
    const slider = screen.getByRole('slider', { name: 'Percent read' });
    // jsdom has no layout engine, so a bare arrow key never reaches the range
    // input's native step-by-1 behavior the browser would apply. The
    // Shift+Arrow "big step" shortcut is handled explicitly in MUI's own JS
    // (not left to the browser), so it fires reliably here — shiftStep
    // defaults to 10, so 42 -> 52.
    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    expect(setProgressDraft).toHaveBeenCalledWith(52);
    expect(scheduleProgressCommit).toHaveBeenCalledWith(book, 52);
    expect(handleUpdateProgress).toHaveBeenCalledWith(book, 52);
  });

  it('shows no progress slider on an unread book with no progress, and does on a part-read one', () => {
    const { unmount } = renderWithProviders(
      <BookDetailModal {...baseProps({ selectedBook: { ...book, shelf: 'unread', readingProgress: 0 } })} />
    );
    expect(screen.queryByRole('slider', { name: 'Percent read' })).not.toBeInTheDocument();
    unmount();
    renderWithProviders(
      <BookDetailModal {...baseProps({ selectedBook: { ...book, shelf: 'want-to-read', readingProgress: 30 } })} />
    );
    expect(screen.getByRole('slider', { name: 'Percent read' })).toBeInTheDocument();
  });

  it('the Shelf sheet has no "No shelf" row: a book with no shelf is checked on Unread', async () => {
    const user = userEvent.setup();
    const handleUpdateShelf = vi.fn();
    renderWithProviders(
      <BookDetailModal {...baseProps({ handleUpdateShelf, selectedBook: { ...book, shelf: '', dateFinished: null } })} />
    );
    await user.click(screen.getByRole('button', { name: 'Shelf' }));
    const unread = await screen.findByRole('button', { name: 'Unread' });
    expect(screen.queryByText('No shelf')).not.toBeInTheDocument();
    expect(unread).toHaveClass('Mui-selected');
    // Picking what it already is writes nothing.
    await user.click(unread);
    expect(handleUpdateShelf).not.toHaveBeenCalled();
  });

  it('the Shelf sheet also offers the real shelves, calling handleUpdateShelf with their id', async () => {
    const user = userEvent.setup();
    const handleUpdateShelf = vi.fn();
    renderWithProviders(<BookDetailModal {...baseProps({ handleUpdateShelf })} />);
    await user.click(screen.getByRole('button', { name: 'Shelf' }));
    const wantToRead = await screen.findByText('Want to read');
    await user.click(wantToRead);
    expect(handleUpdateShelf).toHaveBeenCalledWith(book, 'want-to-read');
  });

  it('opens the More sheet and lists its actions', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BookDetailModal {...baseProps({ basketBookIds: [] })} />);
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByText('Edit metadata')).toBeInTheDocument();
    expect(screen.getByText('Enrich metadata')).toBeInTheDocument();
    expect(screen.getByText('Change cover')).toBeInTheDocument();
    expect(screen.getByText('Download / Convert')).toBeInTheDocument();
    expect(screen.getByText('Upload book file')).toBeInTheDocument();
    expect(screen.getByText('Add to device basket')).toBeInTheDocument();
    expect(screen.getByText('Delete book…')).toBeInTheDocument();
  });

  it('the More sheet offers "Remove from device basket" once the book is already in it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BookDetailModal {...baseProps({ basketBookIds: ['b1'] })} />);
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByText('Remove from device basket')).toBeInTheDocument();
  });

  it('More → "Delete book…" opens the delete confirm dialog', async () => {
    const user = userEvent.setup();
    const setDeleteConfirmOpen = vi.fn();
    renderWithProviders(<BookDetailModal {...baseProps({ setDeleteConfirmOpen })} />);
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByText('Delete book…'));
    expect(setDeleteConfirmOpen).toHaveBeenCalledWith(true);
  });

  it('the delete confirm dialog toggles the "Also delete files" flag', async () => {
    const user = userEvent.setup();
    const setDeleteIncludeFiles = vi.fn();
    renderWithProviders(
      <BookDetailModal {...baseProps({ deleteConfirmOpen: true, setDeleteIncludeFiles })} />
    );
    expect(screen.getByText('Delete this book?')).toBeInTheDocument();
    const checkbox = screen.getByRole('checkbox', { name: 'Also delete its files when it is deleted for good' });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(setDeleteIncludeFiles).toHaveBeenCalledWith(true);
  });

  it('the delete confirm dialog shows checked state and calls the delete handler', async () => {
    const user = userEvent.setup();
    const handleDeleteSelectedBook = vi.fn();
    renderWithProviders(
      <BookDetailModal
        {...baseProps({ deleteConfirmOpen: true, deleteIncludeFiles: true, handleDeleteSelectedBook })}
      />
    );
    expect(screen.getByRole('checkbox', { name: 'Also delete its files when it is deleted for good' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(handleDeleteSelectedBook).toHaveBeenCalledTimes(1);
  });

  /**
   * Going-over 2026-09-05. Two failures used to be invisible:
   *  - a failed shelf move was `console.error` and nothing else, so the sheet
   *    closed, the shelf did not move, and the user was told nothing;
   *  - a failed download wrote into the *library-load* error, which
   *    LibraryView renders as a full-page "Could not load your library" that
   *    replaces the whole grid.
   * Both now arrive as toasts, following the `enrichError` pattern above.
   */
  it('toasts a failed shelf move instead of swallowing it', async () => {
    renderWithProviders(
      <BookDetailModal {...baseProps({ shelfError: 'Failed to update shelf' })} />
    );
    expect(await screen.findByText('Failed to update shelf')).toBeInTheDocument();
  });

  it('toasts a failed download instead of blanking the library', async () => {
    renderWithProviders(
      <BookDetailModal {...baseProps({ downloadError: 'Failed to convert file' })} />
    );
    expect(await screen.findByText('Failed to convert file')).toBeInTheDocument();
  });

  it('shows no toast when neither error is set', () => {
    renderWithProviders(<BookDetailModal {...baseProps()} />);
    expect(screen.queryByText('Failed to update shelf')).not.toBeInTheDocument();
    expect(screen.queryByText('Failed to convert file')).not.toBeInTheDocument();
  });

  it('calls dateFinished "Last read", never "Finished" (Chef, 2026-10-08)', () => {
    const finished = { ...book, shelf: 'read', dateFinished: '2024-03-01T00:00:00.000Z' };
    renderWithProviders(<BookDetailModal {...baseProps({ selectedBook: finished })} />);
    const term = screen.getByText('Last read', { selector: 'dt' });
    // A UTC-midnight calendar day, shown on that day in any timezone.
    expect(term.nextSibling).toHaveTextContent(new Date(2024, 2, 1).toLocaleDateString());
    expect(screen.queryByText('Finished', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('with an editor wired, "Last read" shows even when empty, as Set date', async () => {
    const user = userEvent.setup();
    const setLastReadEditing = vi.fn();
    renderWithProviders(
      <BookDetailModal
        {...baseProps({ selectedBook: { ...book, dateFinished: null }, handleSaveLastRead: vi.fn(), setLastReadEditing })}
      />
    );
    const button = screen.getByRole('button', { name: 'Set last read date' });
    expect(button).toHaveTextContent('Set date');
    await user.click(button);
    expect(setLastReadEditing).toHaveBeenCalledWith(true);
  });

  it('on a phone the sheet has one close button, not the hero\'s and the sheet\'s stacked (review 2026-11-18 #4)', () => {
    const restore = mockMatchMediaMatches(true);
    try {
      const closeBookModal = vi.fn();
      renderWithProviders(<BookDetailModal {...baseProps({ closeBookModal })} />);
      const closes = screen.getAllByRole('button', { name: 'Close' });
      expect(closes).toHaveLength(1);
      expect(closes[0]).toHaveAttribute('data-geek-sheet', 'close');
      fireEvent.click(closes[0]);
      expect(closeBookModal).toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it('rates the book from its own page: the hero\'s stars are the control (review 2026-11-18 #6)', () => {
    const onRate = vi.fn();
    renderWithProviders(<BookDetailModal {...baseProps({ onRate })} />);
    const stars = screen.getByRole('slider', { name: 'Rate Lock In' });
    expect(stars).toHaveAttribute('aria-valuenow', '4');
    // The stars are no longer printed twice as text in the meta line.
    expect(screen.queryByText('★★★★☆')).not.toBeInTheDocument();
    expect(screen.getByTestId('detail-rating-meaning')).toHaveTextContent(/4/);
    fireEvent.keyDown(stars, { key: '5' });
    expect(onRate).toHaveBeenCalledWith(book, 5);
  });

  it('a book not yet read and not rated gets no stars to rate', () => {
    const onRate = vi.fn();
    const unread = { ...book, shelf: 'unread', rating: null };
    renderWithProviders(<BookDetailModal {...baseProps({ onRate, selectedBook: unread })} />);
    expect(screen.queryByRole('slider', { name: /^Rate/ })).not.toBeInTheDocument();
  });

  it('To Kindle asks first and names the address; only Send emails it (review 2026-11-18 #7)', async () => {
    const user = userEvent.setup();
    const handleSendToKindle = vi.fn();
    renderWithProviders(
      <BookDetailModal {...baseProps({ handleSendToKindle, kindleEmail: 'chef@kindle.com' })} />
    );
    await user.click(screen.getByRole('button', { name: 'To Kindle' }));
    expect(handleSendToKindle).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'Send to your Kindle?' });
    expect(within(dialog).getByText('chef@kindle.com')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(handleSendToKindle).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Send to your Kindle?' })).toBeNull());

    await user.click(await screen.findByRole('button', { name: 'To Kindle' }));
    const again = await screen.findByRole('dialog', { name: 'Send to your Kindle?' });
    await user.click(within(again).getByRole('button', { name: 'Send' }));
    expect(handleSendToKindle).toHaveBeenCalledWith(book);
  });

  it('the confirm\'s Send is off while a send is already going', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(
      <BookDetailModal {...baseProps({ kindleEmail: 'chef@kindle.com' })} />
    );
    await user.click(screen.getByRole('button', { name: 'To Kindle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send to your Kindle?' });
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeEnabled();
    rerender(<BookDetailModal {...baseProps({ kindleEmail: 'chef@kindle.com', sendToKindleLoading: true })} />);
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('while the profile is loading, or failed to load, the confirm does not claim there is no address (review 2026-11-19 #10)', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(
      <BookDetailModal {...baseProps({ kindleEmail: null, kindleEmailStatus: 'loading' })} />
    );
    await user.click(screen.getByRole('button', { name: 'To Kindle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send to your Kindle?' });
    expect(within(dialog).queryByText(/no Kindle address/)).toBeNull();
    expect(within(dialog).getByText(/Looking up your Kindle address/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();

    rerender(<BookDetailModal {...baseProps({ kindleEmail: null, kindleEmailStatus: 'error' })} />);
    expect(within(dialog).queryByText(/no Kindle address/)).toBeNull();
    expect(within(dialog).getByText(/Couldn’t load your Kindle address/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('with no Kindle address the confirm says so and cannot send', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BookDetailModal {...baseProps({ kindleEmail: null })} />);
    await user.click(screen.getByRole('button', { name: 'To Kindle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send to your Kindle?' });
    expect(within(dialog).getByText(/no Kindle address/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();
  });
});
