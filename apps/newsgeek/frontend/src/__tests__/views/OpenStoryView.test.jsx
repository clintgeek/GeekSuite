/**
 * /open — "try in order": the publisher if its page works, else
 * removepaywall, then (after Back) archivebuttons, then the error page.
 */
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { newsApi } from '../../bootstrapUser';
import { pageNavigation } from '../../utils/openUrl';
import OpenStoryView from '../../views/OpenStoryView';
import { renderWithProviders } from '../testUtils';

const URL_ = 'https://www.nytimes.com/2026/a?x=1';
const entry = (extra = '') => [`/open?u=${encodeURIComponent(URL_)}&t=Budget${extra}`];
const view = (extra) => renderWithProviders(<OpenStoryView />, { initialEntries: entry(extra) });

let replace;
let assign;
beforeEach(() => {
  replace = vi.spyOn(pageNavigation, 'replace').mockImplementation(() => {});
  assign = vi.spyOn(pageNavigation, 'assign').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('step 1: the publisher', () => {
  test('a page that works opens the original, replacing this entry', async () => {
    const post = vi.spyOn(newsApi, 'post').mockResolvedValue({ data: { verdict: 'open', reason: 'clean' } });
    view();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(URL_));
    expect(post).toHaveBeenCalledWith('/probe', { url: URL_ });
  });
  test('blocked goes to removepaywall', async () => {
    vi.spyOn(newsApi, 'post').mockResolvedValue({ data: { verdict: 'blocked', reason: 'paywall' } });
    view();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`https://www.removepaywall.com/search?url=${encodeURIComponent(URL_)}`));
  });
  test('if the check itself fails, the original opens (never stranded)', async () => {
    vi.spyOn(newsApi, 'post').mockRejectedValue(new Error('offline'));
    view();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(URL_));
  });
  test('blocked: probes once, and this entry becomes the "still walled?" page Back returns to', async () => {
    const post = vi.spyOn(newsApi, 'post').mockResolvedValue({ data: { verdict: 'blocked', reason: 'paywall' } });
    view();
    expect(await screen.findByText(/still walled/i)).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);
  });
  test('a non-web address does nothing but say so', async () => {
    const post = vi.spyOn(newsApi, 'post');
    renderWithProviders(<OpenStoryView />, { initialEntries: ['/open?u=javascript%3Aalert(1)'] });
    expect(await screen.findByText(/can.t be opened/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe('step 3 and 4: after Back', () => {
  test('"Still walled?" does not probe again; archivebuttons copies the link, then goes there', async () => {
    const post = vi.spyOn(newsApi, 'post');
    const write = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    view('&s=next');
    expect(await screen.findByText(/still walled/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('try-archivebuttons'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://www.archivebuttons.com/'));
    expect(write).toHaveBeenCalledWith(URL_);
  });
  test('the original stays one tap away on every screen', async () => {
    view('&s=next');
    expect((await screen.findByTestId('open-original')).getAttribute('href')).toBe(URL_);
  });
  test('the last screen says it plainly and still offers the original', async () => {
    view('&s=failed');
    expect(await screen.findByText(/couldn.t get past this one/i)).toBeInTheDocument();
    expect(screen.getByTestId('open-original').getAttribute('href')).toBe(URL_);
    expect(replace).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});
