/**
 * The AI insights card costs an AI call per load, so it starts collapsed and
 * fetches NOTHING until it's opened (Chef, 2026-09-27: "hide the AI INSIGHTS
 * and don't pull them unless you expand its container").
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { localDateStringDaysAgo } from '@geeksuite/utils';
import { createFitnessTheme } from '../../../theme/theme.jsx';

vi.mock('../../../services/insightsService.js', () => {
  const insightsService = {
    getWeeklyReport: vi.fn(async () => ({ ok: true, type: 'weekly_report', content: 'A steady week.' })),
    chat: vi.fn(),
  };
  return { insightsService, default: insightsService };
});
const { insightsService } = await import('../../../services/insightsService.js');
const { default: AIInsightsCard } = await import('../AIInsightsCard.jsx');

const renderCard = () => render(<ThemeProvider theme={createFitnessTheme('light')}><AIInsightsCard /></ThemeProvider>);
const calls = () => insightsService.getWeeklyReport.mock.calls.length;

describe('AIInsightsCard: nothing is pulled until you open it', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts collapsed and makes no AI call', async () => {
    renderCard();
    expect(screen.getByRole('button', { name: 'Show notes from the AI' })).toHaveAttribute('aria-expanded', 'false');
    await new Promise((r) => setTimeout(r, 50));
    expect(calls()).toBe(0);
  });

  it('opening it fetches the weekly note once, from the local calendar day', async () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Show notes from the AI' }));
    await waitFor(() => expect(calls()).toBe(1));
    expect(insightsService.getWeeklyReport).toHaveBeenCalledWith({ days: 7, start: localDateStringDaysAgo(6) });
  });

  it('picking a chip while collapsed opens it', async () => {
    renderCard();
    fireEvent.click(screen.getByText('This week'));
    expect(await screen.findByText('A steady week.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide notes from the AI' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('refresh is off while collapsed', () => {
    renderCard();
    expect(screen.getByRole('button', { name: /^Refresh/ })).toBeDisabled();
  });
});

describe('AIInsightsCard: Notes from the AI (UX review 2026-10-17, D-11)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('has the weekly note and Ask, and nothing else', () => {
    renderCard();
    expect(screen.getByRole('heading', { name: 'Notes from the AI' })).toBeInTheDocument();
    for (const name of ['This week', 'Ask']) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.queryByText(/^(Advice|Patterns|This morning|Today)$/)).toBeNull();
  });

  it('a note says it was written from 7 days of FOOD logs, when, and that it can be wrong', async () => {
    insightsService.getWeeklyReport.mockResolvedValueOnce({
      ok: true, type: 'weekly_report', content: 'Eat more beans.', generatedAt: new Date().toISOString(), context: { days: 7 },
    });
    renderCard();
    fireEvent.click(screen.getByText('This week'));
    expect(await screen.findByText('Eat more beans.')).toBeInTheDocument();
    expect(screen.getByTestId('ai-note-footer').textContent)
      .toMatch(/^Written by AI from your last 7 days of food logs · \d{1,2}:\d{2} (AM|PM) · It can be wrong — check the numbers above\.$/);
  });

  it('a week with nothing logged is an empty state, not an AI note with a footer', async () => {
    insightsService.getWeeklyReport.mockResolvedValueOnce({ type: 'weekly_report', content: 'No data found.', generatedAt: new Date().toISOString() });
    renderCard();
    fireEvent.click(screen.getByText('This week'));
    expect(await screen.findByTestId('ai-notes-empty')).toHaveTextContent('Log a few days and I’ll write a note on your week here.');
    expect(screen.queryByTestId('ai-note-footer')).toBeNull();
    expect(screen.queryByText('No data found.')).toBeNull();
  });

  // Ask is sent food, weight and blood pressure; no watch data ever reaches it.
  it('Ask claims only what it can see', async () => {
    renderCard();
    fireEvent.click(screen.getByText('Ask'));
    expect(await screen.findByText('I can see your last 30 days of food, weight and blood pressure.')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/sleep/i)).toBeNull();
    expect(calls()).toBe(0);
  });

  it('a failure shows plain words, never the raw error', async () => {
    insightsService.getWeeklyReport.mockRejectedValueOnce(new Error('Request failed with status code 500'));
    renderCard();
    fireEvent.click(screen.getByText('This week'));
    expect(await screen.findByTestId('ai-notes-error')).not.toHaveTextContent(/status code/);
  });
});
