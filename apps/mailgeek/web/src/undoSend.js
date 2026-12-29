// How long a sent letter waits for Undo before it goes (DAILY_USE_SPEC D8).
// An object, so the tests that drive a send through the whole app can turn
// the wait off (their setup does) and the ones about the wait can set it.
export const undoSend = { ms: 6000 };
