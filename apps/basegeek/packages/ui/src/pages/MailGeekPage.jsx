import { useCallback, useEffect, useId, useState } from 'react';
import { Box, Typography, Button, TextField, Stack, Switch, IconButton, CircularProgress } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import VpnKeyIcon from '@mui/icons-material/VpnKey';
import RefreshIcon from '@mui/icons-material/Refresh';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { GeekEmptyState, useToast } from '@geeksuite/ui';
import ConsoleDialog from '../components/primitives/ConsoleDialog';
import api from '../api';
import Panel from '../signalbox/Panel';
import { Dymo } from '../signalbox/Labels';

/**
 * MailGeek — the outgoing mail desk.
 *
 * MailGeek is the suite's one mail relay; this page fronts its admin API
 * through basegeek's /api/mailgeek (admin only). Four panels: is the relay up,
 * who may send through it, a test send, and what it sent lately.
 *
 * A client's key is shown exactly once, in a dialog, when it is created or
 * rotated; MailGeek cannot show it again.
 */
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
const tap = { minHeight: 44 };

/** A plain sentence for a failed call, special-casing the two gateway states. */
function describeError(err, fallback) {
  const e = err?.response?.data?.error;
  if (e?.code === 'MAILGEEK_NOT_CONFIGURED') {
    return 'MailGeek is not set up on baseGeek yet (MAILGEEK_URL and MAILGEEK_ADMIN_KEY are missing).';
  }
  if (e?.code === 'MAILGEEK_UNREACHABLE') {
    return 'MailGeek is not answering. Is the container running?';
  }
  return e?.message || err?.response?.data?.message || fallback;
}

function when(value) {
  if (!value) return 'never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'never';
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function Fact({ label, children }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary' }}>{label}</Typography>
      <Typography sx={{ fontFamily: 'fontFamilyMono', fontSize: '0.875rem', overflowWrap: 'anywhere' }}>{children}</Typography>
    </Box>
  );
}

export default function MailGeekPage() {
  const { notify } = useToast();
  const formId = useId();

  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState(null);
  const [checking, setChecking] = useState(false);

  const [clients, setClients] = useState([]);
  const [clientsError, setClientsError] = useState(null);

  const [entries, setEntries] = useState([]);
  const [logError, setLogError] = useState(null);
  const [logLoading, setLogLoading] = useState(false);

  const [openAdd, setOpenAdd] = useState(false);
  const [form, setForm] = useState({ name: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // { kind: 'rotate'|'delete', client }
  const [secret, setSecret] = useState(null); // { name, key }

  const [to, setTo] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const loadStatus = useCallback(async () => {
    setChecking(true);
    setStatusError(null);
    try {
      const res = await api.get('/mailgeek/status');
      setStatus(res.data);
    } catch (err) {
      setStatus(null);
      setStatusError(describeError(err, 'Could not read MailGeek status.'));
    } finally {
      setChecking(false);
    }
  }, []);

  const loadClients = useCallback(async () => {
    setClientsError(null);
    try {
      const res = await api.get('/mailgeek/clients');
      setClients(res.data.clients || []);
    } catch (err) {
      setClients([]);
      setClientsError(describeError(err, 'Could not load clients.'));
    }
  }, []);

  const loadLog = useCallback(async () => {
    setLogLoading(true);
    setLogError(null);
    try {
      const res = await api.get('/mailgeek/log', { params: { limit: 50 } });
      setEntries(res.data.entries || []);
    } catch (err) {
      setEntries([]);
      setLogError(describeError(err, 'Could not load the send log.'));
    } finally {
      setLogLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    loadClients();
    loadLog();
  }, [loadStatus, loadClients, loadLog]);

  const nameOk = NAME_RE.test(form.name);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!nameOk || busy) return;
    setBusy(true);
    try {
      const body = { name: form.name };
      if (form.note.trim()) body.note = form.note.trim();
      const res = await api.post('/mailgeek/clients', body);
      setOpenAdd(false);
      setForm({ name: '', note: '' });
      setSecret({ name: res.data.client?.name || body.name, key: res.data.key });
      loadClients();
    } catch (err) {
      notify(describeError(err, 'Could not add the client.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    const { kind, client } = confirm;
    const name = encodeURIComponent(client.name);
    setBusy(true);
    try {
      if (kind === 'rotate') {
        const res = await api.post(`/mailgeek/clients/${name}/rotate`);
        setConfirm(null);
        setSecret({ name: client.name, key: res.data.key });
      } else {
        await api.delete(`/mailgeek/clients/${name}`);
        setConfirm(null);
        notify(`Deleted ${client.name}`, 'success');
      }
      loadClients();
    } catch (err) {
      notify(describeError(err, `Could not ${kind} ${client.name}.`), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async (client) => {
    try {
      await api.patch(`/mailgeek/clients/${encodeURIComponent(client.name)}`, { enabled: !client.enabled });
      loadClients();
    } catch (err) {
      notify(describeError(err, `Could not update ${client.name}.`), 'error');
    }
  };

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(secret.key);
      notify('Key copied', 'success');
    } catch {
      notify('Copy failed: select the key and copy it by hand.', 'error');
    }
  };

  const sendTest = async (e) => {
    e.preventDefault();
    if (!to.trim() || testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.post('/mailgeek/test', { to: to.trim() });
      setTestResult({ ok: true, text: `Sent${res.data.messageId ? ` (${res.data.messageId})` : ''}.` });
      loadLog();
    } catch (err) {
      const body = err?.response?.data;
      setTestResult({ ok: false, text: body?.sent === false && body.error ? body.error : describeError(err, 'Test send failed.') });
    } finally {
      setTesting(false);
    }
  };

  const up = status?.upstream;
  const upstreamText = !up ? '' : !up.configured ? 'Not configured' : up.ok === true ? 'Connected' : up.ok === false ? 'Failing' : 'Not checked yet';

  return (
    <Stack spacing={3}>
      <Panel
        title="Status"
        actions={(
          <Button variant="outlined" size="small" startIcon={<RefreshIcon />} onClick={loadStatus} disabled={checking} sx={tap}>
            Check again
          </Button>
        )}
      >
        {statusError ? (
          <Typography role="alert" sx={{ color: 'error.main', fontSize: '0.875rem' }}>{statusError}</Typography>
        ) : !status ? (
          <CircularProgress size={20} aria-label="Loading status" />
        ) : (
          <>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 2 }}>
              <Fact label="Upstream">{upstreamText}</Fact>
              <Fact label="From">{up.from || '—'}</Fact>
              <Fact label="SMTP listener">{status.smtp?.listening ? `port ${status.smtp.port}` : `port ${status.smtp?.port ?? '?'} (not listening)`}</Fact>
              <Fact label="Sent, 24h">{status.counts?.sent24h ?? 0}</Fact>
              <Fact label="Failed, 24h">{status.counts?.failed24h ?? 0}</Fact>
            </Box>
            {up.error && (
              <Typography sx={{ mt: 2, color: 'error.main', fontSize: '0.875rem', overflowWrap: 'anywhere' }}>{up.error}</Typography>
            )}
            {up.checkedAt && (
              <Typography sx={{ mt: 1, fontSize: '0.75rem', color: 'text.secondary' }}>Checked {when(up.checkedAt)}</Typography>
            )}
          </>
        )}
      </Panel>

      <Panel
        title="Clients"
        caption="Apps allowed to send through the relay. Each has its own key."
        actions={(
          <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setOpenAdd(true)} sx={tap}>
            Add client
          </Button>
        )}
      >
        {clientsError ? (
          <Typography role="alert" sx={{ color: 'error.main', fontSize: '0.875rem' }}>{clientsError}</Typography>
        ) : clients.length === 0 ? (
          <GeekEmptyState title="No clients yet" description="Add one to let an app send mail." />
        ) : (
          <Box component="ul" sx={{ m: 0, p: 0 }}>
            {clients.map((c) => (
              <Box
                component="li"
                key={c.name}
                sx={{
                  listStyle: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, py: 1.5,
                  borderBottom: '1px solid', borderColor: 'divider', '&:last-of-type': { borderBottom: 'none' },
                }}
              >
                <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, fontSize: '0.9rem', overflowWrap: 'anywhere' }}>{c.name}</Typography>
                  {c.note && <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary', overflowWrap: 'anywhere' }}>{c.note}</Typography>}
                  <Typography sx={{ fontFamily: 'fontFamilyMono', fontSize: '0.75rem', color: 'text.secondary' }}>
                    last used {when(c.lastUsedAt)} · limit {c.hourlyLimit ?? '—'}/h, {c.dailyLimit ?? '—'}/day
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Switch
                    checked={!!c.enabled}
                    onChange={() => toggleEnabled(c)}
                    inputProps={{ 'aria-label': `${c.enabled ? 'Disable' : 'Enable'} ${c.name}` }}
                    sx={{ my: 0.5 }}
                  />
                  <IconButton aria-label={`Rotate key for ${c.name}`} onClick={() => setConfirm({ kind: 'rotate', client: c })} sx={{ width: 44, height: 44 }}>
                    <VpnKeyIcon fontSize="small" />
                  </IconButton>
                  <IconButton aria-label={`Delete ${c.name}`} onClick={() => setConfirm({ kind: 'delete', client: c })} sx={{ width: 44, height: 44 }}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
              </Box>
            ))}
          </Box>
        )}
      </Panel>

      <Panel title="Test send" caption="Sends a short test message through the upstream mail server.">
        <Box component="form" onSubmit={sendTest} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          <TextField
            label="Send to"
            type="email"
            size="small"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            sx={{ flex: '1 1 220px', '& .MuiInputBase-root': tap }}
            inputProps={{ autoCapitalize: 'none', spellCheck: false, inputMode: 'email' }}
          />
          <Button type="submit" variant="contained" disabled={!to.trim() || testing} sx={tap}>
            {testing ? <CircularProgress size={18} /> : 'Send test'}
          </Button>
        </Box>
        {testResult && (
          <Typography role="status" sx={{ mt: 1.5, fontSize: '0.875rem', color: testResult.ok ? 'success.main' : 'error.main', overflowWrap: 'anywhere' }}>
            {testResult.text}
          </Typography>
        )}
      </Panel>

      <Panel
        title="Send log"
        caption="The latest 50 messages."
        actions={(
          <Button variant="outlined" size="small" startIcon={<RefreshIcon />} onClick={loadLog} disabled={logLoading} sx={tap}>
            Refresh
          </Button>
        )}
      >
        {logError ? (
          <Typography role="alert" sx={{ color: 'error.main', fontSize: '0.875rem' }}>{logError}</Typography>
        ) : entries.length === 0 ? (
          <GeekEmptyState title="Nothing sent yet" description="Messages will show up here." />
        ) : (
          <Box component="ul" sx={{ m: 0, p: 0 }}>
            {entries.map((en) => (
              <Box
                component="li"
                key={en.id}
                sx={{ listStyle: 'none', py: 1.25, borderBottom: '1px solid', borderColor: 'divider', '&:last-of-type': { borderBottom: 'none' } }}
              >
                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1.5, rowGap: 0.5 }}>
                  <Dymo tone={en.status === 'sent' ? 'black' : 'red'} tilt={false}>{en.status}</Dymo>
                  <Typography sx={{ fontFamily: 'fontFamilyMono', fontSize: '0.75rem', color: 'text.secondary' }}>
                    {when(en.at)} · {en.client} · {en.door}
                  </Typography>
                </Box>
                <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, overflowWrap: 'anywhere' }}>{en.subject || '(no subject)'}</Typography>
                <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary', overflowWrap: 'anywhere' }}>to {(en.to || []).join(', ')}</Typography>
                {en.error && <Typography sx={{ fontSize: '0.8125rem', color: 'error.main', overflowWrap: 'anywhere' }}>{en.error}</Typography>}
              </Box>
            ))}
          </Box>
        )}
      </Panel>

      <ConsoleDialog
        open={openAdd}
        onClose={() => setOpenAdd(false)}
        eyebrow="Mail client"
        title="Add client"
        primaryAction={(
          <Button type="submit" form={formId} variant="contained" size="small" disabled={!nameOk || busy} sx={tap}>
            {busy ? <CircularProgress size={18} /> : 'Add'}
          </Button>
        )}
        secondaryAction={<Button onClick={() => setOpenAdd(false)} disabled={busy} size="small" sx={tap}>Cancel</Button>}
      >
        <form id={formId} onSubmit={handleAdd}>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoFocus
              size="small"
              error={!!form.name && !nameOk}
              helperText="Lowercase letters, digits and dashes, 2 to 31 characters."
              inputProps={{ autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false }}
            />
            <TextField
              label="Note"
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              size="small"
              inputProps={{ autoComplete: 'off' }}
            />
          </Stack>
        </form>
      </ConsoleDialog>

      <ConsoleDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        eyebrow="Mail client"
        title={confirm?.kind === 'rotate' ? `Rotate key for ${confirm.client.name}?` : `Delete ${confirm?.client.name ?? 'client'}?`}
        primaryAction={(
          <Button onClick={handleConfirm} color="error" variant="contained" size="small" disabled={busy} sx={tap}>
            {busy ? <CircularProgress size={18} /> : confirm?.kind === 'rotate' ? 'Rotate key' : 'Delete client'}
          </Button>
        )}
        secondaryAction={<Button onClick={() => setConfirm(null)} disabled={busy} size="small" sx={tap}>Cancel</Button>}
      >
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {confirm?.kind === 'rotate'
            ? `The old key stops working at once. ${confirm.client.name} will fail to send until it is given the new one.`
            : `${confirm?.client.name ?? 'This client'} will no longer be able to send mail. It cannot be undone.`}
        </Typography>
      </ConsoleDialog>

      <ConsoleDialog
        open={!!secret}
        onClose={() => setSecret(null)}
        eyebrow="Mail client"
        title={`Key for ${secret?.name ?? ''}`}
        primaryAction={<Button onClick={() => setSecret(null)} variant="contained" size="small" sx={tap}>Done</Button>}
      >
        <Typography variant="body2" sx={{ color: 'warning.main', fontWeight: 600, mb: 1.5 }}>
          Copy this key now. It will not be shown again.
        </Typography>
        <Box
          data-testid="mailgeek-key"
          sx={{ fontFamily: 'fontFamilyMono', fontSize: '0.875rem', p: 1.5, mb: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, overflowWrap: 'anywhere', userSelect: 'all' }}
        >
          {secret?.key}
        </Box>
        <Button variant="outlined" size="small" startIcon={<ContentCopyIcon />} onClick={copyKey} sx={tap}>Copy key</Button>
      </ConsoleDialog>
    </Stack>
  );
}
