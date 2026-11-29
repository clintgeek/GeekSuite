/**
 * StoryGeek navigation config — one source of truth for the sidebar sections
 * and the top bar's page title.
 *
 * The suite grammar (THE_UI_UNIFICATION_PLAN.md §3) wants grouped nav in the
 * sidebar and a real page title in the top bar. Both are derived from the same
 * list here so a route can never appear in one surface and not the other.
 *
 * There used to be a "This Tale" section with one row, "At the Table" — a
 * link to the page you were already on, shown only while you were on it
 * (overnight 2026-11-29: removed).
 *
 * There used to be a "Characters" row here, leading to a "being inscribed"
 * placeholder (UX review 2026-11-18 #7). The real cast lives in the play
 * screen's Party & Threads panel, so the row is gone and `/characters/:id`
 * redirects to the table (App.jsx) for anyone holding an old link.
 */
import BookIcon from '@mui/icons-material/Book';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';

/** The story id embedded in /play/:id (or an old /characters/:id link), or null. */
export function storyIdFrom(pathname) {
  return pathname.match(/^\/(?:play|characters)\/([^/]+)/)?.[1] ?? null;
}

/** Sidebar sections. "Tales" carries the overline the old drawer had. */
export function navSectionsFor() {
  const sections = [
    {
      label: 'Tales',
      items: [
        { id: '/', label: 'Your Tales', to: '/', icon: <BookIcon /> },
        { id: '/create', label: 'Begin a Tale', to: '/create', icon: <AddIcon /> },
        // S-D5: a deleted tale waits here for 30 days.
        { id: '/deleted', label: 'Recently deleted', to: '/deleted', icon: <DeleteOutlineIcon /> },
      ],
    },
  ];

  return sections;
}

/**
 * The row that owns a pathname. A tale at the table belongs to "Your Tales".
 * `'settings'` is the id `GeekSidebar` uses for its footer Settings row.
 */
export function activeNavId(pathname) {
  if (pathname === '/') return '/';
  if (pathname.startsWith('/settings')) return 'settings';
  if (pathname.startsWith('/create')) return '/create';
  if (pathname.startsWith('/deleted')) return '/deleted';
  if (pathname.startsWith('/play')) return '/';
  return undefined;
}

/**
 * Top bar title. The tale's own name is not available here — StoryPlay loads
 * the story over REST into its own state, so there is no shared cache to read
 * from — and StoryPlay already prints the title above the scene, so the bar
 * says "At the Table" rather than duplicating a fetch.
 */
export function pageTitle(pathname) {
  if (pathname.startsWith('/play')) return 'At the Table';
  if (pathname.startsWith('/settings')) return 'Settings';
  if (pathname.startsWith('/create')) return 'Begin a Tale';
  if (pathname.startsWith('/deleted')) return 'Recently deleted';
  if (pathname === '/') return 'Your Tales';
  return 'StoryGeek';
}
