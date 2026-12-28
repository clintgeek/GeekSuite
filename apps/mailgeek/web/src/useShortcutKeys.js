// The mailbox's keyboard shortcuts: one listener, added once (shortcuts.js says which keys, and when one is left alone).
// Split out of App.jsx (READING_SPEC, "App.jsx is split first"); nothing here changed.
import React from 'react';
import { shortcutFor } from './shortcuts.js';

/**
 * @param {{ current: { next: Function, prev: Function, ready: boolean, idle: boolean, reply?: Function, archive?: Function, trash?: Function, openMessage: Function } }} keyActions
 *   a ref the mailbox refills on every render, so the one listener always calls today's handlers
 */
export function useShortcutKeys(keyActions) {
  React.useEffect(() => {
    const onKey = (e) => {
      const action = shortcutFor(e);
      const now = keyActions.current;
      if (!action || !now.idle) return;
      if (action === 'next' || action === 'prev') {
        const to = now[action]();
        if (!to) return;
        e.preventDefault();
        now.openMessage(to);
        // The row comes into view, and takes focus when focus was in the list (or nowhere).
        window.requestAnimationFrame(() => {
          const row = document.querySelector(`[data-row="${to.uid}"]`);
          if (!row) return;
          row.scrollIntoView?.({ block: 'nearest' });
          const at = document.activeElement;
          if (!at || at === document.body || at.hasAttribute?.('data-row')) row.focus({ preventScroll: true });
        });
        return;
      }
      if (!now.ready || !now[action]) return;
      e.preventDefault();
      now[action]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keyActions]);
}
