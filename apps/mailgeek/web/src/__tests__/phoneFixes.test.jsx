// Three things the phone-size check found (#5826): on a 360px phone the mark
// sat on Mark unread when the sending-problems button was in the bar; the
// words under the dock's icons and the badge's count were 11px, under the
// suite's 12px floor; and the manifest had no PNG maskable icon. Fakes only.
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, fireEvent } from '@testing-library/react';
import DockButton from '../DockButton.jsx';
import { createMailTheme } from '../theme/theme.js';

const FOLDERS = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' }];
const MSG = { uid: 1, subject: 'First', from: [{ name: 'Ann', address: 'ann@x.test' }], to: [], cc: [], date: '2026-12-24T10:00:00Z', seen: true, flagged: false, attachments: [], blockedImages: 0, text: 'body of First' };
const state = { rows: [] };
const problem = (clientId, s) => ({ clientId, state: s, identityId: 'me', createdAt: '2026-12-25T10:00:00.000Z', updatedAt: '2026-12-25T10:00:05.000Z', recipientCount: 1, messageId: null, smtpCode: null, copyPending: false, copyGaveUp: false });

vi.mock('../api.js', () => ({
  api: {}, getSendSetup: vi.fn(async () => ({ identities: [{ id: 'me', address: 'me@x.test', name: 'Me' }], drafts: false })),
  listFolders: vi.fn(async () => FOLDERS),
  listMessages: vi.fn(async () => ({ total: 1, messages: [MSG] })),
  getMessage: vi.fn(async (folder) => ({ ...MSG, folder })),
  setSeen: vi.fn(async () => {}), setFlagged: vi.fn(async () => {}), moveMessage: vi.fn(), notJunk: vi.fn(), bulkAction: vi.fn(), searchMessages: vi.fn(),
  getPushKey: vi.fn(), listPushDevices: vi.fn(async () => []), addPushDevice: vi.fn(), removePushDevice: vi.fn(), sendTestPush: vi.fn(),
}));
vi.mock('@geeksuite/auth', () => ({
  SecondFactorGate: ({ children }) => children,
  getMe: vi.fn(), loginRedirect: vi.fn(), startRefreshTimer: vi.fn(), stopRefreshTimer: vi.fn(),
  setupAxiosInterceptors: vi.fn(),
}));
const fake = { send: vi.fn(), draft: vi.fn(), recent: vi.fn(async () => state.rows) };
vi.mock('../sendClient.js', async (orig) => ({ ...(await orig()), createSendClient: () => fake }));

const { Inbox } = await import('../App.jsx');

/** Is there a rule that hides this element on screens under 380px wide? */
function hiddenUnder380(el) {
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (!rule.media || !/max-width:\s*379\.95px/.test(rule.media.mediaText)) continue;
      for (const inner of rule.cssRules) if (el.matches(inner.selectorText) && inner.style.display === 'none') return true;
    }
  }
  return false;
}

describe('the mark in the open letter\'s top bar', () => {
  beforeEach(() => { state.rows = []; localStorage.clear(); window.history.replaceState(null, '', '/'); });
  async function openLetter() {
    globalThis.setViewportSize(360, 640);
    render(<Inbox user={{ id: 'u' }} />);
    fireEvent.click(await screen.findByText('First'));
    await screen.findByText('body of First');
  }

  it('steps aside under 380px when the sending-problems button is in the bar too', async () => {
    state.rows = [problem('11111111-1111-4111-8111-111111111111', 'uncertain'), problem('22222222-2222-4222-8222-222222222222', 'failed')];
    await openLetter();
    await screen.findByLabelText('Sending problems (2)');
    expect(hiddenUnder380(document.querySelector('[data-mail-mark]'))).toBe(true);
  });

  it('stays at every width when there is no such button', async () => {
    await openLetter();
    expect(screen.queryByLabelText(/Sending problems/)).toBeNull();
    expect(hiddenUnder380(document.querySelector('[data-mail-mark]'))).toBe(false);
  });
});

describe('small print', () => {
  it('the word under a dock icon is 12px', () => {
    render(<DockButton label="Move 2 selected to Trash" text="Trash" onClick={() => {}}><span /></DockButton>);
    expect(screen.getByText('Trash')).toHaveStyle({ fontSize: '0.75rem' });
  });

  it('the count on a badge is 12px in both modes', () => {
    for (const mode of ['light', 'dark']) expect(createMailTheme(mode).components.MuiBadge.styleOverrides.badge.fontSize).toBe('0.75rem');
  });
});

describe('the maskable icon', () => {
  const pub = (rel) => path.resolve(process.cwd(), 'public', rel.replace(/^\//, ''));

  it('is in the manifest as a 512px PNG with no alpha, beside the SVG', () => {
    const { icons } = JSON.parse(fs.readFileSync(pub('manifest.json'), 'utf8'));
    const maskable = icons.filter((i) => i.purpose === 'maskable');
    expect(maskable.map((i) => i.type).sort()).toEqual(['image/png', 'image/svg+xml']);
    const png = maskable.find((i) => i.type === 'image/png');
    expect(png.sizes).toBe('512x512');
    const buf = fs.readFileSync(pub(png.src));
    expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect([buf.readUInt32BE(16), buf.readUInt32BE(20)]).toEqual([512, 512]);
    expect(buf[25]).toBe(2); // colour type 2: RGB, no alpha channel
    expect(icons.some((i) => /any/.test(i.purpose) && /maskable/.test(i.purpose))).toBe(false);
  });
});
