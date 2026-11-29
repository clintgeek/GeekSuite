import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import SummaryCards from '../../components/home/SummaryCards';
import { SUMMARY_STATS } from '../fixtures';
import { renderWithProviders } from '../testUtils';

describe('SummaryCards', () => {
  it('renders the three numbers, the egg rate first', () => {
    renderWithProviders(<SummaryCards stats={SUMMARY_STATS} />);

    const labels = screen.getAllByText(/^(Eggs \/ day|Laying hens|Birds)$/).map((n) => n.textContent);
    expect(labels).toEqual(['Eggs / day', 'Laying hens', 'Birds']);
    expect(screen.getByText('9.6')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  // Overnight pass 2026-11-29: "Groups" and "Hatches · recent" (which was in
  // fact every hatch ever logged) left the front page.
  it('no longer shows a group count or a hatch count', () => {
    renderWithProviders(<SummaryCards stats={SUMMARY_STATS} />);
    expect(screen.queryByText('Groups')).not.toBeInTheDocument();
    expect(screen.queryByText('Hatches')).not.toBeInTheDocument();
    expect(screen.queryByText('4')).not.toBeInTheDocument();
  });

  it('shows an em dash for each missing stat with no stats loaded', () => {
    renderWithProviders(<SummaryCards stats={undefined} />);
    expect(screen.getAllByText('—')).toHaveLength(3);
  });
});
