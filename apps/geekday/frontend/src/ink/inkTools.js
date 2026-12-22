/** The tools the day page offers; `apiRef.current.setTool` takes one of these. */
export const INK_TOOLS = ['pen', 'highlight', 'eraser', 'lasso'];
/** tldraw's tool for each of ours (the lasso keeps whatever tool was current). */
export const TLDRAW_TOOL = { pen: 'draw', highlight: 'highlight', eraser: 'eraser' };
/** Pen colours (tldraw's color style names). White is left out: it is invisible on the page. */
export const INK_COLORS = ['black', 'grey', 'blue', 'light-blue', 'violet', 'light-violet', 'green', 'light-green', 'yellow', 'orange', 'red', 'light-red'];
/** What each ink starts as, and what it goes back to when you switch tools. */
export const DEFAULT_INK_COLOR = { pen: 'black', highlight: 'yellow' };
