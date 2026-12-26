/**
 * The switcher roster is data every app renders. MailGeek is served at
 * `mail.clintgeek.com`, not `mailgeek.`, so its url is explicit
 * (apps/mailgeek/DOCS/SUITE_FIT_SPEC.md D3, test S1).
 */
import { describe, expect, it } from 'vitest';
import { GEEKSUITE_APPS } from '../navigation/GeekAppSwitcher.jsx';

describe('GEEKSUITE_APPS', () => {
  it('lists MailGeek at mail.clintgeek.com, after TodoGeek', () => {
    const mail = GEEKSUITE_APPS.find((app) => app.id === 'mailgeek');
    expect(mail).toEqual({ id: 'mailgeek', label: 'MailGeek', monogram: 'ML', url: 'https://mail.clintgeek.com' });
    const ids = GEEKSUITE_APPS.map((app) => app.id);
    expect(ids.indexOf('mailgeek')).toBe(ids.indexOf('todogeek') + 1);
  });

  it('gives every app one id, one monogram and an https url', () => {
    const ids = GEEKSUITE_APPS.map((app) => app.id);
    expect(new Set(ids).size).toBe(ids.length);
    const monograms = GEEKSUITE_APPS.map((app) => app.monogram);
    expect(new Set(monograms).size).toBe(monograms.length);
    for (const app of GEEKSUITE_APPS) expect(app.url).toMatch(/^https:\/\/[a-z]+\.clintgeek\.com$/);
  });
});
