/**
 * SecurityPanel — Account → Security (PASSKEY_GATE_SPEC §6.4, §6.5, §7).
 *
 * Passkeys, recovery codes and signed-in devices. Changing any of them
 * (deleting a passkey, a new code set, signing another device out) needs this
 * device to have passed a passkey or recovery-code check; the panel offers
 * that check inline rather than sending the person elsewhere.
 *
 * Uses basegeek's own `api` instance: same origin, cookie session, so the
 * cookie the verify route sets is what the next request carries.
 */
import { useCallback, useEffect, useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import api from '../api';
import Panel from '../signalbox/Panel';

const BASE = '/auth/second-factor';

function when(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function deviceLabel(ua) {
  const s = String(ua || '');
  if (!s) return 'Unknown device';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android'
    : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : 'Device';
  const browser = /Edg\//.test(s) ? 'Edge' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome'
    : /Safari\//.test(s) ? 'Safari' : '';
  return browser ? `${os} · ${browser}` : os;
}

function message(err) {
  if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return '';
  if (err?.name === 'InvalidStateError') return 'This device already has a passkey for your account.';
  const status = err?.response?.status;
  if (status === 503) return 'The sign-in service is busy. Try again in a moment.';
  if (status === 429) return 'Too many tries. Wait a few minutes and try again.';
  return err?.response?.data?.message || err?.message || 'That didn\u2019t work.';
}

const rowSx = {
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  flexWrap: 'wrap',
  py: 1.5,
  borderTop: '1px solid',
  borderColor: 'line.panel',
};

export default function SecurityPanel({ number }) {
  const [state, setState] = useState({ loading: true, status: null, passkeys: [], devices: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [codes, setCodes] = useState(null);
  const [recovery, setRecovery] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);

  const load = useCallback(async () => {
    try {
      const [status, passkeys, devices] = await Promise.all([
        api.get(`${BASE}/status`),
        api.get(`${BASE}/passkeys`),
        api.get(`${BASE}/devices`),
      ]);
      setState({
        loading: false,
        status: status.data,
        passkeys: passkeys.data.passkeys || [],
        devices: devices.data.devices || [],
      });
    } catch (err) {
      setState((s) => ({ ...s, loading: false }));
      setError(message(err));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmWithPasskey = () => run(async () => {
    const { data } = await api.post(`${BASE}/verify/options`, {});
    const response = await startAuthentication({ optionsJSON: data.options });
    await api.post(`${BASE}/verify/verify`, { challengeId: data.challengeId, response });
  });

  const confirmWithCode = () => run(async () => {
    await api.post(`${BASE}/recovery/verify`, { code: recovery });
    setRecovery('');
    setShowRecovery(false);
  });

  const addPasskey = () => run(async () => {
    const { data } = await api.post(`${BASE}/register/options`, {});
    const response = await startRegistration({ optionsJSON: data.options });
    const result = await api.post(`${BASE}/register/verify`, {
      challengeId: data.challengeId,
      response,
      deviceName: deviceLabel(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
    });
    if (result.data?.recoveryCodes?.length) setCodes(result.data.recoveryCodes);
  });

  const deletePasskey = (id) => run(() => api.delete(`${BASE}/passkeys/${encodeURIComponent(id)}`));
  const newCodes = () => run(async () => {
    const { data } = await api.post(`${BASE}/recovery/regenerate`, {});
    setCodes(data.recoveryCodes);
  });
  const signOut = (family) => run(() => api.delete(`${BASE}/devices/${encodeURIComponent(family)}`));

  const { loading, status, passkeys, devices } = state;
  const verified = Boolean(status?.verified);
  const hasPasskey = passkeys.length > 0;
  const needConfirm = hasPasskey && !verified;

  return (
    <Panel
      id="account-security"
      number={number}
      title="Security"
      caption="Passkeys guard the apps that ask for one (mail). Other apps sign in as before."
    >
      {loading ? (
        <CircularProgress size={22} aria-label="Loading security settings" />
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {error && <Alert severity="error">{error}</Alert>}

          {needConfirm && (
            <Alert
              severity="info"
              action={(
                <Button color="inherit" size="small" onClick={confirmWithPasskey} disabled={busy}>
                  Confirm
                </Button>
              )}
            >
              Confirm it&apos;s you to change these.{' '}
              <Button size="small" sx={{ p: 0, minWidth: 0, verticalAlign: 'baseline' }} onClick={() => setShowRecovery((v) => !v)}>
                Use a recovery code
              </Button>
            </Alert>
          )}
          {needConfirm && showRecovery && (
            <Box component="form" sx={{ display: 'flex', gap: 2 }} onSubmit={(e) => { e.preventDefault(); confirmWithCode(); }}>
              <TextField
                size="small"
                label="Recovery code"
                placeholder="XXXXX-XXXXX"
                value={recovery}
                onChange={(e) => setRecovery(e.target.value)}
                inputProps={{ autoCapitalize: 'characters', spellCheck: false }}
              />
              <Button type="submit" variant="outlined" disabled={busy || !recovery.trim()}>Use code</Button>
            </Box>
          )}

          {codes && (
            <Alert severity="warning" onClose={() => setCodes(null)}>
              <Typography variant="body2" sx={{ mb: 1 }}>
                Your recovery codes. Each works once; this is the only time they&apos;re shown.
              </Typography>
              <Box component="ol" sx={{ m: 0, pl: 5, fontFamily: 'fontFamilyMono', columns: 2 }}>
                {codes.map((c) => <li key={c}>{c}</li>)}
              </Box>
            </Alert>
          )}

          <Box>
            <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
              <Typography component="h3" variant="subtitle2" sx={{ flexGrow: 1 }}>Passkeys</Typography>
              <Button size="small" variant="outlined" onClick={addPasskey} disabled={busy || needConfirm}>
                Add a passkey
              </Button>
            </Box>
            {!hasPasskey && (
              <Typography variant="body2" color="text.secondary">
                None yet. Add one on each device you read mail on.
              </Typography>
            )}
            {passkeys.map((p) => {
              const last = passkeys.length <= 1;
              return (
                <Box key={p.id} sx={rowSx}>
                  <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{p.deviceName}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      Added {when(p.createdAt)} · last used {when(p.lastUsedAt)}
                    </Typography>
                  </Box>
                  <Tooltip title={last ? 'Add another passkey before deleting this one' : ''}>
                    <span>
                      <Button
                        size="small"
                        color="error"
                        onClick={() => deletePasskey(p.id)}
                        disabled={busy || last || !verified}
                        aria-label={`Delete passkey ${p.deviceName}`}
                      >
                        Delete
                      </Button>
                    </span>
                  </Tooltip>
                </Box>
              );
            })}
          </Box>

          {hasPasskey && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Typography variant="body2" sx={{ flexGrow: 1 }}>
                Recovery codes: {status?.recoveryCodesLeft ?? 0} left
              </Typography>
              <Button size="small" onClick={newCodes} disabled={busy || !verified}>New set</Button>
            </Box>
          )}

          <Box>
            <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>Signed-in devices</Typography>
            {devices.length === 0 && (
              <Typography variant="body2" color="text.secondary">No other devices.</Typography>
            )}
            {devices.map((d) => (
              <Box key={d.family} sx={rowSx}>
                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {deviceLabel(d.userAgent)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Signed in {when(d.firstSeen)} · last seen {when(d.lastSeen)}
                  </Typography>
                </Box>
                {d.thisDevice && <Chip size="small" label="This device" />}
                {d.verified && <Chip size="small" variant="outlined" label="Passkey checked" />}
                {!d.thisDevice && (
                  <Button
                    size="small"
                    color="error"
                    onClick={() => signOut(d.family)}
                    disabled={busy || !verified}
                    aria-label={`Sign out ${deviceLabel(d.userAgent)}`}
                  >
                    Sign out
                  </Button>
                )}
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Panel>
  );
}
