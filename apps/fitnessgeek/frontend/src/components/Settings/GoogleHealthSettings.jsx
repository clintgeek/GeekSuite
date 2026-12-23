import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, Typography } from '@mui/material';
import { googleHealthClient } from '../../services/googleHealthClient.js';
import { forgetSource } from '../../services/healthSource.js';
import { errorMessage } from '../../utils/errorMessage.js';
import GoogleHealthCompare from './GoogleHealthCompare.jsx';

// What the OAuth callback tells us it did, via ?googleHealth=…
const RETURN_NOTES = {
  connected: { severity: 'success', text: 'Google Health is connected. Your numbers will start filling in.' },
  denied: { severity: 'info', text: 'You chose not to connect Google Health. Nothing was changed.' },
  scopes: { severity: 'warning', text: 'Google Health needs all three permissions (activity, health metrics and sleep). Connect again and leave every box ticked.' },
  error: { severity: 'error', text: 'Couldn’t connect Google Health. Try again in a minute.' },
};

const when = (iso) => {
  if (!iso) return 'not yet';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 90) return `${mins} minutes ago`;
  if (mins < 60 * 36) return `${Math.round(mins / 60)} hours ago`;
  return new Date(iso).toLocaleDateString();
};

/**
 * Connect, check and disconnect Google Health.
 *
 * Draws NOTHING until the server says it is configured, so shipping this card
 * changes no one's Settings page until GOOGLE_HEALTH_CLIENT_ID/SECRET are set.
 * A read failure also draws nothing: this is an optional extra, and a red box
 * about a feature nobody has switched on is noise.
 */
export default function GoogleHealthSettings({ returnResult = new URLSearchParams(window.location.search).get('googleHealth') }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [comparing, setComparing] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await googleHealthClient.status()); } catch { setStatus(null); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!status?.configured) return null;

  const run = async (fn, fallback) => {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (err) { setError(errorMessage(err, fallback)); } finally { setBusy(false); }
  };

  const connect = () => run(async () => {
    const url = await googleHealthClient.connectUrl();
    if (!url) throw new Error('No link came back');
    window.location.assign(url);
  }, 'Couldn’t start the Google sign-in. Try again.');

  const needsReconnect = status.status === 'needs_reconnect';
  const note = RETURN_NOTES[returnResult];
  const onGoogle = status.source === 'google';
  // Every screen caches the source for a minute; a switch (or a disconnect,
  // which drops the connection and so the google setting) must reach them now.
  const choose = (source) => run(async () => { await googleHealthClient.setSource(source); forgetSource(); },
    'Couldn’t change where your numbers come from. Try again.');

  return (
    <Box data-testid="google-health-settings" sx={{ borderTop: (t) => `1px solid ${t.palette.divider}`, mt: 2, pt: 2 }}>
      <Typography component="h3" sx={{ fontWeight: 600 }}>Google Health</Typography>
      {note && <Alert severity={note.severity} sx={{ mt: 1 }}>{note.text}</Alert>}
      {error && <Alert severity="error" role="alert" sx={{ mt: 1 }}>{error}</Alert>}

      {needsReconnect && (
        <Alert severity="warning" role="alert" data-testid="google-health-reconnect" sx={{ mt: 1 }}>
          {status.reason === 'scopes'
            ? 'Google Health is missing a permission. Connect again and leave every box ticked.'
            : 'Google stopped sharing your data with FitnessGeek. Connect again to resume; until then the numbers from Google Health are out of date.'}
        </Alert>
      )}

      {!status.connected && !needsReconnect && (
        <Typography sx={{ color: 'text.secondary', fontSize: '0.9375rem', mt: 1 }}>
          Read your steps, distance, calories, sleep and resting heart rate from Google Health. Read-only: FitnessGeek never writes to it.
        </Typography>
      )}

      {status.connected && (
        <Typography data-testid="google-health-synced" sx={{ color: 'text.secondary', fontSize: '0.9375rem', mt: 1 }}>
          Connected. Last updated {when(status.lastSyncAt)}.
          {status.lastSyncError ? ` The last attempt failed: ${status.lastSyncError}.` : ''}
        </Typography>
      )}

      {(status.connected || onGoogle) && (
        <FormControl component="fieldset" data-testid="google-health-source" sx={{ mt: 2, display: 'block' }} disabled={busy}>
          <FormLabel component="legend" sx={{ color: 'text.primary', fontWeight: 600, fontSize: '0.9375rem' }}>
            Daily numbers come from
          </FormLabel>
          <RadioGroup value={onGoogle ? 'google' : 'garmin'} onChange={(e) => choose(e.target.value)}>
            <FormControlLabel value="garmin" control={<Radio />} label="Garmin" sx={{ minHeight: 44 }} />
            {/* Switching onto a lapsed connection is refused by the server too. */}
            <FormControlLabel value="google" control={<Radio />} label="Google Health" disabled={busy || (!onGoogle && !status.connected)} sx={{ minHeight: 44 }} />
          </RadioGroup>
          <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem' }}>
            Steps, distance, calories, sleep and resting heart rate on Today and Activity. Compare the two first.
          </Typography>
        </FormControl>
      )}

      {status.connected && (
        <Box sx={{ mt: 1 }}>
          <Button
            variant="text"
            onClick={() => setComparing((v) => !v)}
            aria-expanded={comparing}
            data-testid="google-health-compare-toggle"
            sx={{ minHeight: 44, px: 0 }}
          >
            {comparing ? 'Hide the Garmin comparison' : 'Compare with Garmin'}
          </Button>
          {comparing && <GoogleHealthCompare />}
        </Box>
      )}

      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mt: 2 }}>
        {(!status.connected || needsReconnect) && (
          <Button variant="tonal" onClick={connect} disabled={busy} sx={{ minHeight: 44 }}>
            {needsReconnect ? 'Reconnect Google Health' : 'Connect Google Health'}
          </Button>
        )}
        {status.connected && !confirming && (
          <>
            <Button variant="tonal" onClick={() => run(googleHealthClient.syncNow, 'Couldn’t update from Google Health. Try again.')} disabled={busy} sx={{ minHeight: 44 }}>
              Update now
            </Button>
            <Button variant="text" onClick={() => setConfirming(true)} disabled={busy} sx={{ minHeight: 44 }}>
              Disconnect
            </Button>
          </>
        )}
        {status.connected && confirming && (
          <>
            <Typography sx={{ alignSelf: 'center', fontSize: '0.9375rem' }}>Stop reading from Google Health?</Typography>
            <Button variant="tonal" onClick={() => run(async () => { await googleHealthClient.disconnect(); forgetSource(); setConfirming(false); }, 'Couldn’t disconnect. Try again.')} disabled={busy} sx={{ minHeight: 44 }}>
              Yes, disconnect
            </Button>
            <Button variant="text" onClick={() => setConfirming(false)} sx={{ minHeight: 44 }}>Keep it</Button>
          </>
        )}
      </Box>
    </Box>
  );
}
