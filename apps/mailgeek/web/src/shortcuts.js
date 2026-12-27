// Keyboard shortcuts for the mailbox, for a screen with a real keyboard:
//
//   j  next letter        k  previous letter
//   r  reply              e  archive           #  or Delete  move to Trash
//
// They are single keys, so they must never fire while someone is writing, and
// never under a layer that is on top of the mailbox. Three things keep them
// quiet:
//   - the key came with Ctrl, Alt or Meta, is a held-down repeat, is part of
//     composing a character, or something already handled it;
//   - focus is in a field (an input, a textarea, a select, anything editable,
//     an open combobox, a menu or a listbox) or anywhere inside a dialog. The
//     folder title is a combobox that keeps focus after a folder is picked;
//     closed, it takes no letters, so it does not silence the keys;
//   - a layer is open: a dialog or a menu is on screen, or the entry the
//     browser is on belongs to one (the suite's back stack marks those).
//     Opening a letter from under a compose would add the mailbox's history
//     entry on top of the compose's, and the two would then unwind in the
//     wrong order.

const KEYS = { j: 'next', k: 'prev', r: 'reply', e: 'archive', '#': 'trash', Delete: 'trash' };

/** What the tooltip and aria-keyshortcuts say for each action. */
export const SHORTCUT_KEYS = { next: 'J', prev: 'K', reply: 'R', archive: 'E', trash: '#' };

const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"][aria-expanded="true"], [role="listbox"], [role="menu"], [role="menuitem"], [role="option"], [role="dialog"], [role="alertdialog"]';

/** Is this element somewhere a keystroke is text, or a control with keys of its own? */
export function inField(el) {
  return Boolean(el && typeof el.closest === 'function' && el.closest(FIELD));
}

/** Is a layer on top of the mailbox: a dialog or a menu on screen, or an overlay's history entry? */
export function layerOpen(win = window) {
  const held = win.history?.state?.__geekBack;
  if (Array.isArray(held) && held.length > 0) return true;
  // A layer kept in the page while closed (a menu that stays mounted) does not count.
  return [...win.document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .MuiModal-root')]
    .some((el) => !el.closest('.MuiModal-hidden, [hidden], [aria-hidden="true"]'));
}

/**
 * The action a keydown asks for ('next' | 'prev' | 'reply' | 'archive' |
 * 'trash'), or null when it is not a shortcut or must be left alone.
 */
export function shortcutFor(event, win = window) {
  if (!event || event.defaultPrevented || event.repeat || event.isComposing) return null;
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  const action = Object.prototype.hasOwnProperty.call(KEYS, event.key) ? KEYS[event.key] : null;
  if (!action) return null;
  if (inField(event.target) || inField(win.document.activeElement)) return null;
  if (layerOpen(win)) return null;
  return action;
}

/** The letter after (`step` 1) or before (-1) the open one; the first when none is open and going forward. */
export function neighbour(items, openUid, step) {
  if (!Array.isArray(items) || items.length === 0) return null;
  if (openUid == null) return step > 0 ? items[0] : null;
  const at = items.findIndex((m) => m.uid === openUid);
  if (at < 0) return null;
  return items[at + step] || null;
}
