import { knownOffline } from './unreachable.js';

/** How long the server may take before the saved copy is drawn meanwhile. */
export const PATIENCE_MS = 1200;

/**
 * Read a list, or draw the one saved on this phone when the server can't be
 * reached or is slow about it. `show` gets the saved one, the server's, or
 * both in that order; never the saved one after the server's.
 *
 * @returns {Promise<'fresh'|'saved'|'nothing'>} which one is on screen at the end
 */
export async function freshOrSaved({ read, saved, show, patience = PATIENCE_MS }) {
  let done = false;
  let shown = false;
  const showSaved = async () => {
    const value = await Promise.resolve().then(saved).catch(() => null);
    if (done || shown || !value) return;
    shown = true;
    show(value);
  };
  const timer = setTimeout(showSaved, knownOffline() ? 0 : patience);
  try {
    const value = await read();
    done = true;
    show(value);
    return 'fresh';
  } catch {
    clearTimeout(timer);
    await showSaved();
    return shown ? 'saved' : 'nothing';
  } finally {
    done = true;
    clearTimeout(timer);
  }
}
