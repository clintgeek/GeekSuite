import { describe, it, expect } from 'vitest';
import { activeNavId, navSectionsFor, pageTitle, storyIdFrom } from '../../components/navConfig';

// UX review 2026-11-18, StoryGeek #7: "Characters" led to a placeholder.
// Overnight 2026-11-29: "This Tale › At the Table" was a link to the page you
// were already on, shown only while you were on it — gone.
describe('navConfig', () => {
  it('offers the same three rows inside a tale as outside, and no dead-end rows', () => {
    const inside = navSectionsFor('/play/abc');
    expect(inside.map((s) => s.label)).toEqual(['Tales']);
    expect(inside[0].items.map((i) => i.label)).toEqual(['Your Tales', 'Begin a Tale', 'Recently deleted']);
    expect(inside.flatMap((s) => s.items).some((i) => /character|at the table/i.test(i.label))).toBe(false);
    expect(navSectionsFor('/')).toEqual(inside);
  });

  it('calls the create page what the sidebar and the FAB call it', () => {
    expect(pageTitle('/create')).toBe('Begin a Tale');
  });

  it('lights "Your Tales" while a tale is open', () => {
    expect(activeNavId('/play/abc')).toBe('/');
  });

  it('still reads the tale from an old /characters link', () => {
    expect(storyIdFrom('/characters/abc')).toBe('abc');
    expect(pageTitle('/play/abc')).toBe('At the Table');
  });
});
