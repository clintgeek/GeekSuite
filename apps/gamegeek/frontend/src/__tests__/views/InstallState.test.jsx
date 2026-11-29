/**
 * Installed → Playing (apps/gamegeek/DOCS/PLAYNITE_IMPORT.md): the copy's
 * "Installed" mark and the Settings preview/auto-import lines.
 *
 * The retired "Not installed anymore — how did it end?" prompt (replaced on
 * 2026-10-09 by the import moving the game to Backlog itself) is gone from
 * the app: no banner, no Cleanup switch, no `decide` link param. The gateway
 * keeps resolveInstallFlag / needsDecision for old tabs (OVERNIGHT_2026-11-29).
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import CopiesSection from '../../views/detail/CopiesSection';
import { FilterSections } from '@geeksuite/collection';
import PlaynitePreview, { previewSummary } from '../../views/settings/PlaynitePreview';
import { dropStatusMessage } from '../../views/settings/PlayniteImportCard';
import { activeChips, DEFAULT_OPEN, SECTIONS } from '../../utils/facets';
import { DEFAULT_STATE, EMPTY_FILTER, readLibraryState, stateToParams, toFilterInput } from '../../utils/libraryFilter';
import { renderWithProviders } from '../testUtils';

describe('the retired install prompt is gone from the library filters', () => {
  const lib = () => ({ state: { ...DEFAULT_STATE, filter: { ...EMPTY_FILTER } }, toggle: vi.fn(), update: vi.fn() });
  const facets = { total: 40, metadata: [{ value: 'no-match', count: 2 }], needsDecision: 3 };

  it('the Cleanup section offers metadata problems only, even when old flags exist', () => {
    renderWithProviders(
      <FilterSections sections={SECTIONS} lib={lib()} facets={{ base: facets, current: facets }} open={{ ...DEFAULT_OPEN, metadata: true }} onToggleSection={() => {}} />
    );
    expect(screen.queryByRole('checkbox', { name: /not installed anymore/i })).toBeNull();
    expect(screen.getByRole('group', { name: 'Metadata' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/not installed anymore/i);
  });

  it('an old ?decide=1 link opens the whole library: no filter, no chip', () => {
    const state = readLibraryState(new URLSearchParams('decide=1'));
    expect(state.filter.needsDecision).toBeUndefined();
    expect(stateToParams(state).toString()).toBe('');
    expect(toFilterInput(state.filter)).toBeNull();
    expect(activeChips(state)).toEqual([]);
  });
});

describe('copies and Settings', () => {
  it('an installed Playnite copy says "Installed"; an uninstalled or manual one does not', () => {
    renderWithProviders(
      <CopiesSection
        copies={[
          { id: 'a', platform: 'pc', format: 'digital', storefront: 'epic', fromPlaynite: true, installed: true },
          { id: 'b', platform: 'pc', format: 'digital', storefront: 'gog', fromPlaynite: true, installed: false },
          { id: 'c', platform: 'switch', format: 'physical', storefront: 'retail', fromPlaynite: false, installed: null },
        ]}
        onEdit={() => {}}
      />
    );
    expect(screen.getAllByText('· Installed')).toHaveLength(1);
  });

  it('the dry run preview and the auto-import line report moves both ways when there are any', () => {
    const preview = {
      total: 3,
      counts: { create: 0, addCopy: 0, update: 2, unchanged: 1, skippedHidden: 0, notInFile: 0, invalid: 0, movedToPlaying: 2, movedToBacklog: 1 },
      samples: {},
    };
    renderWithProviders(<PlaynitePreview preview={preview} />);
    expect(screen.getByTestId('playnite-install-summary')).toHaveTextContent(
      "2 installed games move to Playing. 1 Playing game isn't installed anymore and moves to Backlog."
    );
    const line = dropStatusMessage({
      enabled: true,
      watching: true,
      folder: 'gamegeek-import/chef/',
      lastFile: { status: 'imported', processedAt: new Date().toISOString(), counts: { update: 2, movedToPlaying: 2, movedToBacklog: 1, removedHidden: 3 } },
    });
    expect(line).toMatch(/\(2 updated, 2 moved to Playing, 1 moved to Backlog, 3 hidden removed\)$/);
  });

  it('the dry run says what hiding in Playnite and deleting in GameGeek do', () => {
    const preview = { total: 4, counts: { unchanged: 1, removedHidden: 2, skippedDeleted: 1 }, samples: { removedHidden: [{ title: 'Dying Light The Bozak' }] } };
    renderWithProviders(<PlaynitePreview preview={preview} />);
    expect(screen.getByTestId('playnite-removal-summary')).toHaveTextContent(
      '2 hidden in Playnite are removed from GameGeek (unhide them to bring them back). 1 you deleted from GameGeek stays deleted (restore from Deleted games below).'
    );
    expect(previewSummary(preview).shelfChanges).toBe(2);
  });

  it('no install summary when nothing moved or flagged', () => {
    renderWithProviders(<PlaynitePreview preview={{ total: 1, counts: { unchanged: 1 }, samples: {} }} />);
    expect(screen.queryByTestId('playnite-install-summary')).toBeNull();
  });
});
