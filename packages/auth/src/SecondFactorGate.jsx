import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Drawer,
  Link,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { refreshSession, setSecondFactorHandler } from './authClient.js';
import {
  enrollPasskey,
  getSecondFactorStatus,
  guessDeviceName,
  isCeremonyCancelled,
  verifyWithPasskey,
  verifyWithRecoveryCode,
} from './secondFactorClient.js';

/**
 * <SecondFactorGate> — wrap a gated app's UI in it (PASSKEY_GATE_SPEC §5).
 *
 * Mounting it registers the handler the axios interceptor calls when a
 * request comes back 403 `second_factor_required`. A non-axios caller
 * (Apollo, fetch) calls `requestSecondFactor()` from `@geeksuite/auth`
 * itself and replays when it resolves true.
 *
 * What the person sees, one sheet at a time:
 *   - has a passkey  → "Confirm it's you" → the browser's passkey prompt
 *                      (or "Use a recovery code")
 *   - no passkey yet → "Set up a passkey" → prompt → the 10 recovery codes,
 *                      shown once
 *   - after a recovery code → offer to add a passkey on this device
 *
 * The passkey prompt needs a tap (Safari refuses one that wasn't started by
 * the person), so the sheet always shows a button rather than prompting on
 * open.
 *
 * Props:
 *   appName  – shown in the copy ("MailGeek wants to confirm it's you")
 *   baseUrl  – basegeek origin; defaults to VITE_BASEGEEK_URL
 */
export default function SecondFactorGate({ appName = 'This app', baseUrl, children }) {
  const [view, setView] = useState(null); // null = closed
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const resolverRef = useRef(null);

  const settle = useCallback((ok) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setView(null);
    setBusy(false);
    setError('');
    setCode('');
    setCodes(null);
    if (resolve) resolve(ok);
  }, []);

  const open = useCallback(() => new Promise((resolve) => {
    resolverRef.current = resolve;
    setError('');
    setView('loading');
    getSecondFactorStatus({ baseUrl })
      .then((s) => {
        if (s.verified) {
          // This device already passed (another tab or app on it did the
          // ceremony), but the token this page holds predates that. A
          // refresh mints one that carries the passkey; nothing to show.
          return refreshSession().then(() => settle(true));
        }
        setDeviceName(guessDeviceName());
        setView(s.passkeys > 0 ? 'verify' : 'enroll');
      })
      .catch((err) => {
        setError(describe(err));
        setView('verify');
      });
  }), [baseUrl, settle]);

  useEffect(() => setSecondFactorHandler(open), [open]);

  // Unmounting with a ceremony pending must not leave a request hanging.
  useEffect(() => () => {
    if (resolverRef.current) resolverRef.current(false);
    resolverRef.current = null;
  }, []);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      if (!isCeremonyCancelled(err)) setError(describe(err));
    } finally {
      setBusy(false);
    }
  };

  const onPasskey = () => run(async () => {
    await verifyWithPasskey({ baseUrl });
    settle(true);
  });

  const onEnroll = () => run(async () => {
    const result = await enrollPasskey({ deviceName: deviceName.trim(), baseUrl });
    if (result.recoveryCodes?.length) {
      setCodes(result.recoveryCodes);
      setView('codes');
    } else {
      settle(true);
    }
  });

  const onRecovery = () => run(async () => {
    await verifyWithRecoveryCode(code, { baseUrl });
    setCode('');
    setView('suggestEnroll');
  });

  return (
    <>
      {children}
      <Drawer
        anchor="bottom"
        open={view !== null}
        onClose={() => { if (!busy && view !== 'codes') settle(false); }}
        PaperProps={{
          sx: {
            maxWidth: 480,
            mx: 'auto',
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            px: 6,
            pt: 6,
            pb: 'calc(24px + env(safe-area-inset-bottom))',
          },
        }}
      >
        <Box role="dialog" aria-labelledby="second-factor-title">
          {view === 'loading' && (
            <Stack alignItems="center" sx={{ py: 6 }}>
              <CircularProgress size={28} aria-label="Checking" />
            </Stack>
          )}

          {view === 'verify' && (
            <Stack spacing={4}>
              <Typography id="second-factor-title" variant="h6">Confirm it&apos;s you</Typography>
              <Typography variant="body2" color="text.secondary">
                {appName} asks for your passkey once on each device. You won&apos;t be asked
                again here unless you sign in anew or don&apos;t use this device for 30 days.
              </Typography>
              {error && <Alert severity="error">{error}</Alert>}
              <Button variant="contained" size="large" onClick={onPasskey} disabled={busy}>
                {busy ? 'Waiting for your passkey…' : 'Use passkey'}
              </Button>
              <Stack direction="row" justifyContent="space-between">
                <Link component="button" type="button" onClick={() => { setError(''); setView('recovery'); }}>
                  Use a recovery code
                </Link>
                <Link component="button" type="button" onClick={() => settle(false)} disabled={busy}>
                  Not now
                </Link>
              </Stack>
            </Stack>
          )}

          {(view === 'enroll' || view === 'suggestEnroll') && (
            <Stack spacing={4}>
              <Typography id="second-factor-title" variant="h6">
                {view === 'enroll' ? 'Set up a passkey' : 'Add a passkey on this device?'}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {view === 'enroll'
                  ? `${ appName } needs a passkey: your fingerprint, face or screen lock confirms it's you. You'll get recovery codes to keep in case you lose this device.`
                  : 'Your recovery code worked. Add a passkey so you don\u2019t need a code next time.'}
              </Typography>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField
                label="Name this passkey"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                inputProps={{ maxLength: 60 }}
                size="small"
              />
              <Button variant="contained" size="large" onClick={onEnroll} disabled={busy}>
                {busy ? 'Waiting for your passkey…' : 'Set up passkey'}
              </Button>
              <Link
                component="button"
                type="button"
                onClick={() => settle(view === 'suggestEnroll')}
                disabled={busy}
                sx={{ alignSelf: 'flex-end' }}
              >
                Not now
              </Link>
            </Stack>
          )}

          {view === 'recovery' && (
            <Stack spacing={4} component="form" onSubmit={(e) => { e.preventDefault(); onRecovery(); }}>
              <Typography id="second-factor-title" variant="h6">Use a recovery code</Typography>
              <Typography variant="body2" color="text.secondary">
                Each code works once.
              </Typography>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField
                label="Recovery code"
                placeholder="XXXXX-XXXXX"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
                inputProps={{ autoCapitalize: 'characters', spellCheck: false }}
                size="small"
                autoFocus
              />
              <Button type="submit" variant="contained" size="large" disabled={busy || !code.trim()}>
                Continue
              </Button>
              <Link component="button" type="button" onClick={() => { setError(''); setView('verify'); }} sx={{ alignSelf: 'flex-start' }}>
                Back
              </Link>
            </Stack>
          )}

          {view === 'codes' && codes && (
            <Stack spacing={4}>
              <Typography id="second-factor-title" variant="h6">Save your recovery codes</Typography>
              <Typography variant="body2" color="text.secondary">
                If you lose every device with a passkey, one of these gets you back in. Each
                works once. This is the only time they&apos;re shown.
              </Typography>
              <Box
                component="ol"
                sx={{
                  m: 0,
                  pl: 6,
                  fontFamily: 'monospace',
                  fontSize: 16,
                  columns: 2,
                  columnGap: 6,
                }}
              >
                {codes.map((c) => <li key={c}>{c}</li>)}
              </Box>
              <Button
                variant="outlined"
                onClick={() => navigator.clipboard?.writeText(codes.join('\n')).catch(() => {})}
              >
                Copy codes
              </Button>
              <Button variant="contained" size="large" onClick={() => settle(true)}>
                I&apos;ve saved them
              </Button>
            </Stack>
          )}
        </Box>
      </Drawer>
    </>
  );
}

function describe(err) {
  if (err?.status === 503) return 'The sign-in service is busy. Try again in a moment.';
  if (err?.status === 429) return 'Too many tries. Wait a few minutes and try again.';
  if (err?.code === 'network') return 'Can\u2019t reach the sign-in service. Check your connection.';
  if (err?.name === 'InvalidStateError') return 'This device already has a passkey for your account.';
  return err?.message || 'That didn\u2019t work. Try again.';
}
