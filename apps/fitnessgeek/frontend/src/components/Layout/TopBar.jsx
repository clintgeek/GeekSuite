/**
 * FitnessGeek top bar — route-derived title, the day in words, and the suite's
 * fixed right cluster (theme → switcher → account).
 *
 * Before this migration the left slot was empty and the avatar deep-linked
 * straight to /settings on desktop while opening a hand-rolled nav Menu on
 * mobile. Both are gone: the avatar is now a real account menu on every
 * width (Settings, Sign out), and the shell's own hamburger + drawer cover
 * mobile navigation.
 */
import { Typography } from '@mui/material';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@geeksuite/auth';
import { GeekTopBar } from '@geeksuite/ui';
import { useThemeMode } from '@geeksuite/user';
import { APP_NAME, pageTitle } from './navConfig.jsx';
import { displayNameFrom, initialsFrom, secondaryFrom } from './userDisplay.js';
import { maySignOut } from '../../offline/signOut.js';

const TopBar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const { theme: themeMode, toggleTheme } = useThemeMode();

  const handleLogout = async () => {
    if (!(await maySignOut())) return;
    logout();
    navigate('/login');
  };

  return (
    <GeekTopBar
      title={pageTitle(location.pathname)}
      themeMode={themeMode}
      onThemeToggle={toggleTheme}
      currentApp={APP_NAME}
      sx={{
        '& [data-geek-topbar="title"]': { fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.2 },
        // On a phone the tab bar is the navigation: no hamburger and no
        // nine-dot grid beside it, just the page's name and the account
        // (2026-11-28: three unlabelled icons in every header). The other
        // Geek apps are reached from More.
        '& [data-geek-topbar="menu"], & [data-geek-topbar="switcher"]': { display: { xs: 'none', md: 'inline-flex' } },
      }}
      actions={
        // The day in words, never abbreviated (plan item 8). Hidden on a
        // phone, where the page itself says "Today".
        <Typography
          sx={{
            fontSize: '1rem',
            fontWeight: 500,
            color: 'text.secondary',
            whiteSpace: 'nowrap',
            display: { xs: 'none', md: 'block' },
          }}
        >
          {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </Typography>
      }
      account={{
        name: displayNameFrom(user),
        secondary: secondaryFrom(user),
        initials: initialsFrom(user),
        onSettings: () => navigate('/settings'),
        onSignOut: handleLogout,
      }}
    />
  );
};

export default TopBar;
