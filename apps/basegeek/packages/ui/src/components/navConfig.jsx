/**
 * baseGeek navigation config — one source of truth for the sidebar sections
 * and the top bar's page title.
 *
 * The suite grammar (THE_UI_UNIFICATION_PLAN.md §3) wants grouped nav in the
 * sidebar and a real page title in the top bar. Both are derived from the same
 * list, so a route can never appear on one surface and be missing from the
 * other.
 *
 * Account and Settings deliberately have NO nav row: per the grammar they live
 * in the sidebar footer (user chip / Settings) and the top bar account menu.
 * They still need titles, hence `chromeTitles`.
 */
import HomeIcon from '@mui/icons-material/Home';
import StorageIcon from '@mui/icons-material/Storage';
import PeopleIcon from '@mui/icons-material/People';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import MailOutlineIcon from '@mui/icons-material/MailOutline';

/**
 * Two sections, grouped by what the operator is doing:
 *   Overview — the signal box itself
 *   Services — the shared backends baseGeek fronts
 *
 * There is no longer an Access section. API keys were a row of their own until
 * aiGeek began resolving the calling app from the key's `appName`; a key is now
 * an app's identity rather than a standalone credential, so it lives on the
 * AIGeek console beside the routing row it decides. `/api-keys` redirects to
 * that tab (see App.jsx) — the route still resolves, it just has no nav row.
 */
export const navSections = [
  {
    label: 'Overview',
    items: [
      // `title` overrides the top bar label: the row reads "Home" next to the
      // brand, but the page it opens is the Signal Box dashboard. (The suite
      // app switcher still calls baseGeek "Mission Control"; that label lives
      // in the shared package.)
      { id: '/', label: 'Home', title: 'Signal Box', to: '/', icon: <HomeIcon /> },
    ],
  },
  {
    label: 'Services',
    items: [
      // `adminOnly` rows are hidden from non-admins by `visibleNavSections`.
      // All three sit behind `requireAdmin` / `requireAdminUser` on the API,
      // so for anyone else the row was a link to a page full of 403s.
      //
      // Plain words, and the order of how often each is looked at (2026-11-29):
      // "what did AI cost, which provider is failing" most, the databases
      // next, the user list least. The rows used to read DataGeek / UserGeek
      // / AIGeek — service names that say nothing about what is behind them.
      // The one-line `description` says what each page holds; the routes and
      // the service names in the docs are unchanged.
      { id: '/aigeek', label: 'AI', description: 'Cost, providers, app keys', to: '/aigeek', icon: <SmartToyIcon />, adminOnly: true },
      { id: '/datageek', label: 'Databases', description: 'Mongo, Redis, Postgres, Influx', to: '/datageek', icon: <StorageIcon />, adminOnly: true },
      { id: '/usergeek', label: 'Users', description: 'Who can sign in', to: '/usergeek', icon: <PeopleIcon />, adminOnly: true },
      { id: '/mailgeek', label: 'Mail', title: 'MailGeek', description: 'Outgoing mail relay', to: '/mailgeek', icon: <MailOutlineIcon />, adminOnly: true },
    ],
  },
];

/**
 * The sections a given role should see. Sections that empty out entirely are
 * dropped rather than left as a bare heading over nothing.
 *
 * `pageTitle` and `activeNavId` deliberately keep working off the full list: a
 * hidden row is still a real route, and a non-admin who types the URL should
 * get the redirect from `RequireAdmin` with the right title in the top bar on
 * the way past — not "baseGeek" and a blank.
 */
export function visibleNavSections(isAdmin) {
  if (isAdmin) return navSections;
  return navSections
    .map((section) => ({ ...section, items: section.items.filter((item) => !item.adminOnly) }))
    .filter((section) => section.items.length > 0);
}

/** Routes reachable only from the chrome (footer chip / Settings row / menu). */
const chromeTitles = {
  '/account': 'Account',
  '/settings': 'Settings',
};

const navItems = navSections.flatMap((section) => section.items);

/** Every id that can own a pathname, nav rows plus the chrome routes. */
const matchableIds = [...navItems.map((item) => item.id), ...Object.keys(chromeTitles)];

/**
 * The id that owns a pathname. "/" only matches itself; everything else matches
 * its own subtree, so /datageek/mongo still lights up DataGeek. Returning
 * '/settings' here is what makes `GeekSidebar`'s footer Settings row selected —
 * the primitive has no router and compares `activeId` to `settings.to`.
 */
export function activeNavId(pathname) {
  if (pathname === '/') return '/';
  return matchableIds
    .filter((id) => id !== '/' && (pathname === id || pathname.startsWith(`${id}/`)))
    .sort((a, b) => b.length - a.length)[0];
}

/** Top bar title: the current page's name, or the app name when nothing matches. */
export function pageTitle(pathname) {
  const id = activeNavId(pathname);
  if (!id) return 'baseGeek';
  if (chromeTitles[id]) return chromeTitles[id];
  const item = navItems.find((entry) => entry.id === id);
  return item?.title ?? item?.label ?? 'baseGeek';
}
