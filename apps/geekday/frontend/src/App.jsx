/**
 * GeekDay root: the session gate and the routes (the day page, the week spread). Each screen owns its own
 * state and queries.
 *
 * Session rules are the suite's: the shared session keeper asks `getMe()` on
 * load and keeps the last known user when the server can't be reached; no user
 * shows the splash, whose button goes to basegeek's sign-in (spec req 17);
 * the refresh timer keeps the session warm. A failed request never signs
 * anyone out here — the shared Apollo link and @geeksuite/auth decide when a
 * session is dead, and a 5xx is never that verdict (DOCS/THE_CONTEXT.md §3.3).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Box, CircularProgress, Typography } from '@mui/material';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useApolloClient } from '@apollo/client';
import { getMe, loginRedirect, logout as logoutRequest, onLogout, startRefreshTimer, stopRefreshTimer, createSessionKeeper, clearCachedUser } from '@geeksuite/auth';
import { useUser } from '@geeksuite/user';
import { GeekToastProvider, LoginSplash } from '@geeksuite/ui';
import DayPage from './pages/DayPage.jsx';
import WeekPage from './pages/WeekPage.jsx';
import { resetDayNoteStores, unsavedDayNoteStores } from './store/dayNoteStore.js';
import { forgetDaySavedCopy, savedCopyFor } from './offline/savedCopy.js';
import { currentTaskQueue, signOutQuestion } from './offline/taskQueue.js';
import { requestPersistence } from '@geeksuite/offline';
import { DISPLAY_FONT } from './theme/theme.js';
import BackgroundReader from './components/BackgroundReader.jsx';

export const APP_ID = 'geekday';

export function Booting({ label = 'Opening today’s page…' }) {
  return (
    <Box
      sx={{
        minHeight: '100vh',
        '@supports (height: 100dvh)': { minHeight: '100dvh' },
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        bgcolor: 'background.default',
        color: 'text.secondary',
      }}
    >
      <Typography sx={{ fontFamily: DISPLAY_FONT, fontSize: '1.75rem', fontWeight: 600, color: 'text.primary' }}>GeekDay</Typography>
      <CircularProgress size={22} aria-hidden />
      <Typography sx={{ fontSize: '0.875rem' }}>{label}</Typography>
    </Box>
  );
}

export default function App() {
  const client = useApolloClient();
  const { bootstrap, reset: resetUserStore } = useUser();
  const [session, setSession] = useState({ loading: true, user: null });
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');
  const keeperRef = useRef(null);

  useEffect(() => {
    // The suite's session keeper (OFFLINE_PLAN A1): only a 401 that survived
    // a refresh signs out. An unreachable server keeps the last known user,
    // and a known user is shown before the check answers.
    let timerStarted = false;
    let profileWanted = true;
    const keeper = createSessionKeeper({
      getMe,
      onUser: (me) => {
        // Before the routes mount: the day page reads this device's copy as it opens.
        if (savedCopyFor(me?.id ?? me?._id ?? null)) requestPersistence();
        setError('');
        setSession({ loading: false, user: me });
        if (!timerStarted) {
          timerStarted = true;
          startRefreshTimer(() => {
            timerStarted = false;
            clearCachedUser();
            setSession({ loading: false, user: null });
          });
        }
        if (profileWanted) {
          profileWanted = false;
          bootstrap().catch(() => {});
        }
      },
      onSignedOut: () => {
        if (timerStarted) {
          timerStarted = false;
          stopRefreshTimer();
        }
        setSession({ loading: false, user: null });
      },
      onConnectionProblem: (problem) => {
        // The profile load that went out with the cached user failed with the
        // server; ask again when it answers.
        if (problem) profileWanted = true;
        // Only read when nobody is known on this device (the splash shows it).
        setError(problem ? 'Can’t reach GeekDay right now. Trying again.' : '');
      },
      onSettled: () => setSession((prev) => (prev.loading ? { ...prev, loading: false } : prev)),
    });
    keeperRef.current = keeper;
    keeper.start();
    return () => {
      keeper.stop();
      keeperRef.current = null;
      stopRefreshTimer();
    };
  }, [bootstrap]);

  const endSession = () => {
    keeperRef.current?.stop();
    clearCachedUser();
    // Signing out leaves nothing of this person's on the device.
    forgetDaySavedCopy().catch(() => {});
    resetUserStore();
    resetDayNoteStores();
    stopRefreshTimer();
    client.clearStore().catch(() => {});
    setSession({ loading: false, user: null });
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onLogout(endSession), [client, resetUserStore]);

  const handleSignOut = () => {
    // Signing out removes what is kept on this device, unsent changes and
    // ink included: ask first when there are any (OFFLINE_PLAN §3.1).
    const question = signOutQuestion(currentTaskQueue()?.getState().waiting || 0, unsavedDayNoteStores().length);
    if (question && !window.confirm(question)) return;
    logoutRequest();
    endSession();
  };

  if (session.loading) return <Booting label="Checking who’s here…" />;

  if (!session.user) {
    return (
      <LoginSplash
        appName="geek"
        appSuffix="day"
        taglineLine1="One page per day."
        taglineLine2="Your tasks beside your handwriting."
        description="A paper planner that remembers: today’s TodoGeek tasks next to a page you write on with a pen. Circle a line and it becomes a task."
        features={['Today’s tasks', 'A page of ink per day', 'Circle to task', 'Clock when docked']}
        onLogin={() => {
          setSigningIn(true);
          setError('');
          loginRedirect(APP_ID, window.location.href, 'login');
        }}
        loading={signingIn}
        error={error}
        logoColor="text.primary"
        logoSuffixColor="secondary.main"
        inkColors={['rgba(178, 58, 34, 0.14)', 'rgba(34, 50, 74, 0.12)']}
      />
    );
  }

  return (
    <GeekToastProvider>
      {/* Reads pages nobody is writing on, so they are searchable in NoteGeek. */}
      <BackgroundReader />
      <Routes>
        <Route path="/" element={<DayPage onSignOut={handleSignOut} />} />
        <Route path="/day/:dayKey" element={<DayPage onSignOut={handleSignOut} />} />
        <Route path="/week" element={<WeekPage />} />
        <Route path="/week/:dayKey" element={<WeekPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </GeekToastProvider>
  );
}
