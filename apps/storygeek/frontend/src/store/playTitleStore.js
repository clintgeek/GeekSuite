import { create } from 'zustand';

/**
 * The open tale's title, for the top bar (overnight 2026-11-29).
 *
 * On a phone the play screen used to spend two rows on chrome before the
 * prose: the top bar said "At the Table" and, under it, the page printed the
 * tale's title again with a genre/turn/day line. Now StoryPlay puts the
 * title here, the top bar shows it on a phone, and the page's own header
 * folds into the one row that holds the way back, the scene and the tools.
 *
 * Not persisted: StoryPlay sets it when a tale loads and clears it when it
 * leaves, so a stale title can never outlive its page.
 */
const usePlayTitleStore = create((set) => ({
  title: null,
  setTitle: (title) => set({ title: title || null }),
}));

export default usePlayTitleStore;
