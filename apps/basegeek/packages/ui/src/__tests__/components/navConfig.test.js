/**
 * navConfig — the sidebar rows and the top bar title come from one list.
 *
 * 2026-11-29: the admin rows say what they hold in plain words (AI,
 * Databases, Users) instead of service names (AIGeek, DataGeek, UserGeek),
 * in the order they are checked, each with a one-line description.
 */
import { describe, it, expect } from 'vitest';
import { navSections, visibleNavSections, pageTitle, activeNavId } from '../../components/navConfig';

const servicesRows = () => navSections.find((s) => s.label === 'Services').items;

describe('navConfig', () => {
  it('names the admin pages in plain words, most-checked first', () => {
    expect(servicesRows().map((item) => item.label)).toEqual(['AI', 'Databases', 'Users', 'Mail']);
  });

  it('gives every admin row a one-line description of what is behind it', () => {
    for (const item of servicesRows()) {
      expect(item.description).toEqual(expect.any(String));
      expect(item.description.length).toBeGreaterThan(0);
    }
  });

  it('keeps the routes, so old links and bookmarks still land', () => {
    expect(servicesRows().map((item) => item.to)).toEqual(['/aigeek', '/datageek', '/usergeek', '/mailgeek']);
  });

  it('titles the top bar with the same plain word as the row', () => {
    expect(pageTitle('/aigeek')).toBe('AI');
    expect(pageTitle('/datageek')).toBe('Databases');
    expect(pageTitle('/usergeek')).toBe('Users');
    expect(pageTitle('/')).toBe('Signal Box');
    expect(pageTitle('/settings')).toBe('Settings');
    expect(activeNavId('/datageek/mongo')).toBe('/datageek');
  });

  it('hides the admin rows, and their emptied section, from everyone else', () => {
    const labels = visibleNavSections(false).map((s) => s.label);
    expect(labels).toEqual(['Overview']);
  });
});
