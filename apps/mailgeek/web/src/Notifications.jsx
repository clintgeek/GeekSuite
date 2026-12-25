/**
 * New-mail notifications for this device (INBOX_SPEC §4.4). Phone first:
 * permission is asked only from the button tap (iOS requires that, and only
 * once the app is on the Home Screen). Lists every device that gets pushes,
 * each with Remove; signing a device out in basegeek drops it on its own.
 */
import React from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, List, ListItem,
  ListItemText, Stack, Typography,
} from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { deviceLabel, pushSupport, urlBase64ToUint8Array } from './pushHelpers.js';
import { addPushDevice, getPushKey, listPushDevices, removePushDevice, sendTestPush } from './api.js';

function problem(err) {
  const code = err?.response?.data?.error;
  if (code === 'push_not_configured') return 'Notifications are not set up on the server yet.';
  if (code === 'endpoint_not_public' || code === 'endpoint_not_https') return 'This browser’s push service was refused.';
  if (code === 'too_many_subscriptions') return 'Too many devices. Remove one first.';
  if (code === 'slow_down') return 'Wait a few seconds before sending another test.';
  if (err?.name === 'NotAllowedError') return 'Notifications are blocked for this site in the browser settings.';
  return 'Something went wrong. Try again.';
}

export function NotificationsView({ support, devices, busy, error, info, onEnable, onTest, onRemove }) {
  const here = devices.some((d) => d.thisDevice);
  return (
    <Stack spacing={3}>
      {!support.ok && (
        <Alert severity="info">
          {support.reason === 'ios-home-screen'
            ? 'On iPhone and iPad: add MailGeek to your Home Screen, open it from there, then turn notifications on.'
            : 'This browser can’t receive notifications.'}
        </Alert>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {info && <Alert severity="success">{info}</Alert>}
      <Typography variant="body2" color="text.secondary">
        A notification shows the sender and subject of new Inbox mail. Junk and mail you have already read never notify.
      </Typography>
      {support.ok && (
        <Stack direction="row" spacing={2}>
          <Button variant="contained" onClick={onEnable} disabled={busy}>{here ? 'Renew for this device' : 'Turn on for this device'}</Button>
          {here && <Button onClick={onTest} disabled={busy}>Send a test</Button>}
        </Stack>
      )}
      <div>
        <Typography variant="subtitle2" component="h2">Devices getting notifications</Typography>
        {devices.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>None yet.</Typography>
        ) : (
          <List dense disablePadding>
            {devices.map((d) => (
              <ListItem key={d.id} disableGutters secondaryAction={
                <IconButton edge="end" aria-label={`Remove ${d.label}`} onClick={() => onRemove(d)} disabled={busy}><DeleteOutlineIcon /></IconButton>
              }>
                <ListItemText primary={`${d.label}${d.thisDevice ? ' (this device)' : ''}`}
                  secondary={d.createdAt ? `Since ${new Date(d.createdAt).toLocaleDateString()}` : null} />
              </ListItem>
            ))}
          </List>
        )}
      </div>
    </Stack>
  );
}

export default function NotificationsDialog({ open, onClose }) {
  const support = React.useMemo(() => pushSupport(), []);
  const [devices, setDevices] = React.useState([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [info, setInfo] = React.useState('');

  const refresh = React.useCallback(async () => {
    try { setDevices(await listPushDevices()); } catch (err) { setError(problem(err)); }
  }, []);
  React.useEffect(() => { if (open) { setError(''); setInfo(''); refresh(); } }, [open, refresh]);

  const run = async (fn) => {
    setBusy(true); setError(''); setInfo('');
    try { await fn(); } catch (err) { setError(problem(err)); } finally { setBusy(false); }
  };

  const onEnable = () => run(async () => {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { setError('Notifications were not allowed.'); return; }
    const key = await getPushKey();
    const reg = await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe().catch(() => {});
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
    await addPushDevice(sub.toJSON(), deviceLabel());
    await refresh();
    setInfo('Notifications are on for this device.');
  });

  const onTest = () => run(async () => {
    const out = await sendTestPush();
    setInfo(out.sent > 0 ? 'Test sent. It should arrive in a few seconds.' : 'Nothing was sent. Turn notifications on again for this device.');
    await refresh();
  });

  const onRemove = (d) => run(async () => {
    await removePushDevice(d.id);
    if (d.thisDevice && support.ok) {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe().catch(() => {});
    }
    await refresh();
  });

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Notifications</DialogTitle>
      <DialogContent>
        <NotificationsView support={support} devices={devices} busy={busy} error={error} info={info}
          onEnable={onEnable} onTest={onTest} onRemove={onRemove} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Done</Button></DialogActions>
    </Dialog>
  );
}
