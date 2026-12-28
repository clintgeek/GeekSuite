/**
 * The suite top bar with MailGeek's own controls in its slots.
 * Split out of App.jsx (READING_SPEC, "App.jsx is split first"); nothing here changed.
 */
import React from 'react';
import { Badge, Box, Button, IconButton, Tooltip, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import { useThemeMode } from '@geeksuite/user';
import { GeekTopBar, useGeekShell } from '@geeksuite/ui';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import { SERIF, useAirmail } from './theme/airmail.js';
import { SearchBox } from './MessageList.jsx';
import { TAP, visuallyHidden } from './shared.js';

const APP = 'mailgeek';

/** The suite name set as a letterhead: a small stamp and the serif wordmark. */
function Wordmark({ compact = false, hidden = false, crowded = false }) {
  const a = useAirmail();
  // `hidden` keeps the slot, so what follows stays at the right-hand end.
  if (hidden) return <Box sx={{ flex: 1, minWidth: 0 }} />;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0 }}>
      {/* `crowded`: one button more than usual in the bar. Under 380px that leaves the 30px mark no room, and it would sit on the next button. */}
      <Box aria-hidden data-mail-mark sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: '8px', bgcolor: a.accent, color: a.onAccent, display: 'grid', placeItems: 'center', ...(crowded && { '@media (max-width: 379.95px)': { display: 'none' } }) }}>
        <MailOutlineIcon sx={{ fontSize: 18 }} />
      </Box>
      <Typography component="div" noWrap sx={{ fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem', lineHeight: 1, letterSpacing: '-0.01em', ...(compact && visuallyHidden) }}>MailGeek</Typography>
    </Box>
  );
}

const iconSx = { fontSize: 20 };

function accountName(user) {
  return user?.displayName || user?.name || user?.username || user?.email?.split('@')[0] || '';
}

/**
 * The suite top bar, with MailGeek's own controls in its slots (SUITE_FIT_SPEC §3).
 *
 *   desktop:       wordmark · search · problems, notifications, New message · theme, switcher, account
 *   phone, list:   wordmark · search toggle, problems · switcher, account (notifications, theme and sign out in its menu)
 *   phone, reader: Back · stamp · read, flag · problems, New message · switcher, account
 *   phone on its side, reader: Back · every action for the letter · problems · switcher, account
 *     (the letter then has no bar of its own: the screen is too short for three)
 *
 * On a phone the search toggle swaps the wordmark for the field; Back or
 * clearing brings the wordmark back. The theme toggle folds into the account
 * menu by itself below the shell's breakpoint.
 */
export default function MailTopBar({ user, reading, composeInBar = false, readerActions = null, readerFull = false, fabShown = false, problemCount, onProblems, onNotifications, canSend, onCompose, search, onSearch, onClearSearch, onBack, onSignOut }) {
  const a = useAirmail();
  const { isMobile } = useGeekShell();
  const { theme: mode, toggleTheme } = useThemeMode();
  const [searchOpen, setSearchOpen] = React.useState(false);
  const searching = Boolean(search);
  const phoneSearch = isMobile && !reading && (searchOpen || searching);

  // Closing phone search hands focus back to the toggle, a new element by then.
  const toggleRef = React.useRef(null);
  const wasSearching = React.useRef(phoneSearch);
  React.useEffect(() => {
    if (wasSearching.current && !phoneSearch && isMobile && !reading) toggleRef.current?.focus();
    wasSearching.current = phoneSearch;
  }, [phoneSearch, isMobile, reading]);

  // A search that ends by any road (the X, Back, a change of folder) takes the phone's field with it.
  const wasActive = React.useRef(searching);
  React.useEffect(() => {
    if (wasActive.current && !searching) setSearchOpen(false);
    wasActive.current = searching;
  }, [searching]);

  const closeSearch = () => { setSearchOpen(false); if (searching) onClearSearch(); };
  const field = (props) => (
    <SearchBox active={searching} query={search?.query || ''} onSearch={onSearch} onClear={() => { setSearchOpen(false); onClearSearch(); }} {...props} />
  );

  const problemsButton = problemCount > 0 && (
    <Tooltip title="Sending problems">
      <IconButton onClick={onProblems} aria-label={`Sending problems (${problemCount})`} color="warning" sx={TAP}>
        <Badge badgeContent={problemCount} color="warning"><ReportProblemOutlinedIcon /></Badge>
      </IconButton>
    </Tooltip>
  );
  const name = accountName(user);
  const account = {
    name: name || undefined,
    secondary: user?.email && user.email !== name ? user.email : undefined,
    initials: (name || 'M').charAt(0).toUpperCase(),
    extraItems: isMobile
      ? [{ id: 'notifications', label: 'Notifications', icon: <NotificationsNoneIcon sx={iconSx} />, onClick: onNotifications }]
      : undefined,
    onSignOut,
  };

  let leading;
  let mobileActions = null;
  if (phoneSearch) {
    leading = <IconButton onClick={closeSearch} aria-label="Close search" sx={{ ...TAP, ml: '-8px', color: a.ink }}><ArrowBackIcon /></IconButton>;
  } else if (reading) {
    // One pane and a letter in it. `reading` follows the mailbox's own layout,
    // not the shell's breakpoint: a big phone on its side is wider than that
    // breakpoint and still shows one pane, so it needs Back here too.
    leading = <IconButton onClick={onBack} aria-label="Back to list" sx={{ ...TAP, ml: '-8px', color: a.ink }}><ArrowBackIcon /></IconButton>;
    mobileActions = (
      <>
        {readerActions}
        {problemsButton}
        {!readerFull && canSend && <Tooltip title="New message"><IconButton onClick={onCompose} aria-label="New message" sx={{ ...TAP, color: a.accent }}><EditOutlinedIcon /></IconButton></Tooltip>}
      </>
    );
  } else {
    mobileActions = (
      <>
        <Tooltip title="Search"><IconButton ref={toggleRef} onClick={() => setSearchOpen(true)} aria-label="Search mail" aria-expanded="false" sx={{ ...TAP, color: a.ink2 }}><SearchIcon /></IconButton></Tooltip>
        {problemsButton}
        {composeInBar && canSend && <Tooltip title="New message"><IconButton onClick={onCompose} aria-label="New message" sx={{ ...TAP, color: a.accent }}><EditOutlinedIcon /></IconButton></Tooltip>}
      </>
    );
  }

  return (
    <GeekTopBar
      elevation={0}
      currentApp={APP}
      leading={leading}
      // The field takes focus when the person opens it, not when it comes back with results
      // already showing: that would raise the keyboard over them and take focus from the row (Gemmy #5536).
      title={phoneSearch ? field({ autoFocus: !searching, onEscape: closeSearch }) : <Wordmark compact={reading} hidden={reading && readerFull} crowded={reading && problemCount > 0} />}
      search={isMobile || reading ? undefined : field({ sx: { maxWidth: 520, mx: 'auto' } })}
      themeMode={mode}
      onThemeToggle={toggleTheme}
      actions={reading ? mobileActions : (
        <>
          {problemsButton}
          <Tooltip title="Notifications"><IconButton onClick={onNotifications} aria-label="Notifications" sx={{ ...TAP, color: a.ink2 }}><NotificationsNoneIcon /></IconButton></Tooltip>
          {/* Not while the list's floating button is on screen: one New message at a time. */}
          {canSend && !fabShown && (
            <Button variant="contained" onClick={onCompose} aria-label="New message" startIcon={<EditOutlinedIcon />} sx={{ minHeight: 44, mx: '4px', px: '16px', borderRadius: '20px', whiteSpace: 'nowrap' }}>
              New message
            </Button>
          )}
        </>
      )}
      mobileActions={mobileActions}
      account={account}
      sx={{
        bgcolor: a.paper, color: a.ink, backgroundImage: 'none', boxShadow: 'none', border: 0,
        '& .MuiToolbar-root': { pl: '16px', pr: '8px', gap: '4px' },
        '& [data-geek-topbar="theme"], & [data-geek-topbar="switcher"]': { color: a.ink2 },
        // The field takes the width while phone search is open.
        ...(phoneSearch ? { '& [data-geek-topbar="switcher"], & [data-geek-topbar="account"]': { display: 'none' } } : null),
      }}
    />
  );
}
