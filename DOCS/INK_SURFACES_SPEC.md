# Writing surfaces: one gesture policy (NoteGeek sketch, GeekDay day page)

Decided by Chef 2026-12-22 (Zulip #2575, #2578, #2581). Spec: what the work
should do. Code: `packages/ink/src/palmGuard.js` (shared), GeekDay
`ink/pageGestures.js`, NoteGeek `utils/lockPinchZoom.js` (`guardTouchCamera`).

## Why
A resting palm sometimes zoomed or moved the page. The old rule ("a touch is
a palm if the pen is near") fails when the hand lands before the pen is in
range, which is exactly the "I didn't see the dot first" case.

## Gestures (both surfaces)
| Input | Result |
|---|---|
| Pen | writes; never moves the page |
| One finger, page can be written on | nothing (draws only if "Finger draws" is on, or no pen has ever been seen on the device) |
| One finger, read-only page | scrolls |
| Two fingers (deliberate, see below) | pan the page |
| Pinch / spread | nothing. No pinch zoom anywhere |
| Wheel | scrolls; Ctrl+wheel zooms (NoteGeek menu zoom also stays) |

## Palm rules (palmGuard.js)
1. A contact 24 px or wider never moves the page.
2. Two fingers scroll only when: exactly two live touches, neither wide, at
   least 60 px apart, no pen near.
3. A touch that lands while the pen is near (hover or down, or within 800 ms)
   is a palm until it lifts.
4. If the pen arrives while touches are already down, those touches were a
   palm: all become palms and the page returns to where it was when the first
   of them landed. A scroll that ended before the pen came is never undone.

## Tests (all red when the rule is reverted)
- palmGuard.test.js: each rule, plus snapshot-from-first-touch.
- GeekDay pageGestures.test.js: palm lands first then pen; wide contact;
  knuckles; two fingers never zoom; one finger does nothing.
- NoteGeek lockPinchZoom.test.js: pinch events dropped for palms, pen-arrival
  restore, undo.

## GeekDay page (done 2026-12-22)
Vertical pan only, no zoom (`MAX_ZOOM_FACTOR = 1`: the page is exactly as wide
as the pane), unlimited length (`MIN_SHEETS = 1`; a whole sheet is always free
below the lowest ink, so the page grows as you write down it). Ctrl+wheel and
a trackpad pinch do nothing. The Fit button is gone.
Tools: pen, highlighter, colour, eraser, todo lasso, undo/redo, finger-writing
toggle, paper type. Pen and highlighter each remember their own colour
(pen black, highlighter yellow to start; not kept across reloads). No full
screen. The day swipe stays: there is no horizontal pan left to collide with.
NoteGeek: unchanged apart from palm/pinch; Zoom menu with % stays.

## Needs a real tablet
Palm behaviour cannot be proven by synthetic events. Chef to try: rest the
hand and write without waiting for the pen dot; two-finger scroll; one finger
does nothing; a deliberate scroll right before writing is not undone.
