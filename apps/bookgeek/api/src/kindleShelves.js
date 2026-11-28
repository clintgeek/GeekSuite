/**
 * The Kindle page's shelf picker and its filter (routes/kindleRoutes.js).
 *
 * The page is server-rendered, so it cannot read the web's BUILT_IN_SHELVES
 * (web/src/hooks/useProfile.js) or the gateway's `shelfMatch()`
 * (apps/basegeek/packages/api/src/graphql/bookgeek/filters.js). Both are
 * copied here and must stay in step with them: every built-in shelf, and
 * "unread" = shelf unread or empty, and the book not finished.
 */

/** "all" first, then the built-in shelves. */
export const KINDLE_SHELVES = [
  "all",
  "unread",
  "reading",
  "on-reader",
  "read",
  "want-to-read",
  "abandoned",
  "need-to-find",
];

/** One shelf as a Mongo condition over the reader-overlaid book; null for "all". */
export function kindleShelfMatch(shelf) {
  if (!shelf || shelf === "all") return null;
  if (shelf !== "unread") return { shelf };
  return {
    $and: [
      { $or: [{ shelf: "unread" }, { shelf: { $exists: false } }, { shelf: null }, { shelf: "" }] },
      {
        $nor: [
          { shelf: "read" },
          { shelf: "abandoned" },
          { readCount: { $gt: 0 } },
          { dateFinished: { $exists: true, $ne: null } },
        ],
      },
    ],
  };
}
