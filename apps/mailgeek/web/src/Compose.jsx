/**
 * Compose (SENDING_SPEC §3–§6), basic on purpose (Chef #3776): From, To, Cc,
 * Subject and body. Reply and reply-all start from GET /api/send/draft, which
 * picks the identity, fills the recipients and says whether a footer goes on.
 *
 * The rule that matters: ONE compose = ONE clientId (sendClient.js). The id is
 * made when the compose opens and kept until the mail is sent. When the answer
 * is lost or the send is in doubt, the form LOCKS to the exact message that was
 * tried, so pressing Send again repeats that same message under that same id
 * and the server can never send it twice. Changing it means "Edit as a new
 * message": a new id, with a plain warning that the first may already be out.
 */
import React from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, MenuItem, Stack, TextField, Typography, useMediaQuery,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { isFinal, newClientId, outcomeText } from './sendClient.js';

/** "Ann <ann@x.test>, bob@y.test" ↔ [{ name, address }]. Names with , ; < > " show as the bare address. */
export function formatRecipients(list) {
  return (list || [])
    .map((r) => {
      const address = typeof r === 'string' ? r : r?.address;
      const name = typeof r === 'string' ? '' : (r?.name || '').trim();
      if (!address) return '';
      return name && !/[,;<>"]/.test(name) ? `${name} <${address}>` : address;
    })
    .filter(Boolean)
    .join(', ');
}

export function parseRecipients(text) {
  return String(text || '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = /^(.*?)\s*<([^<>]+)>$/.exec(s);
      return m ? { name: m[1].trim(), address: m[2].trim() } : { name: '', address: s };
    });
}

export function replySubject(subject) {
  const s = (subject || '').trim();
  return /^re:/i.test(s) ? s : `Re: ${s}`.trim();
}

// After these outcomes the server may hold this clientId with THIS content, so
// the form stays exactly as it was tried until the person chooses otherwise.
const LOCKING = new Set(['uncertain', 'unconfirmed']);
// After these nothing went out and the id was refused for good: a new id is right.
const NEW_ID_AFTER = new Set(['failed']);

/**
 * @param {{
 *   start: { mode: 'new' } | { mode: 'reply' | 'all', folder: string, uid: number, subject?: string },
 *   identities: { id: string, address: string, name?: string }[],
 *   client: ReturnType<import('./sendClient.js').createSendClient>,
 *   onClose: () => void,
 *   onSent: (result: object) => void,
 * }} props
 */
export default function Compose({ start, identities, client, onClose, onSent }) {
  const phone = !useMediaQuery('(min-width:900px)');
  const isReply = start.mode !== 'new';
  const [clientId, setClientId] = React.useState(() => newClientId());
  const [identityId, setIdentityId] = React.useState(identities[0]?.id || '');
  const [to, setTo] = React.useState('');
  const [cc, setCc] = React.useState('');
  const [subject, setSubject] = React.useState(isReply ? replySubject(start.subject) : '');
  const [text, setText] = React.useState('');
  const [footer, setFooter] = React.useState(null);
  const [draftState, setDraftState] = React.useState(isReply ? 'loading' : 'ready'); // loading | ready | error
  const [sending, setSending] = React.useState(false);
  const [result, setResult] = React.useState(null);
  const [tried, setTried] = React.useState(null); // the exact payload last posted under clientId
  const [replaced, setReplaced] = React.useState(false);

  React.useEffect(() => {
    if (!isReply) return undefined;
    let alive = true;
    client.draft(start.folder, start.uid, { all: start.mode === 'all' })
      .then((d) => {
        if (!alive) return;
        if (d.identityId) setIdentityId(d.identityId);
        setTo(formatRecipients(d.to));
        setCc(formatRecipients(d.cc));
        setFooter(d.footer || null);
        setDraftState('ready');
      })
      .catch(() => alive && setDraftState('error'));
    return () => { alive = false; };
  // The draft is read once per compose.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const locked = Boolean(tried && result && LOCKING.has(result.outcome));
  const fieldsOff = locked || sending || draftState !== 'ready';

  const send = async () => {
    if (sending) return;
    let id = clientId;
    let payload = tried;
    if (!locked) {
      if (result && NEW_ID_AFTER.has(result.outcome)) {
        id = newClientId();
        setClientId(id);
      }
      payload = {
        clientId: id,
        identityId,
        to: parseRecipients(to),
        cc: parseRecipients(cc),
        subject,
        text,
        ...(isReply ? { inReplyTo: { folder: start.folder, uid: start.uid } } : {}),
      };
    }
    setSending(true);
    setTried(payload);
    try {
      const out = await client.send(payload);
      setResult(out);
      if (isFinal(out)) onSent(out);
    } finally {
      setSending(false);
    }
  };

  const editAsNew = () => {
    setClientId(newClientId());
    setTried(null);
    setResult(null);
    setReplaced(true);
  };

  const severity = !result ? 'info'
    : result.outcome === 'sent' ? 'success'
      : result.outcome === 'uncertain' || result.outcome === 'unconfirmed' ? 'warning' : 'error';

  return (
    <Dialog open fullScreen={phone} fullWidth maxWidth="md" onClose={sending ? undefined : onClose} aria-labelledby="compose-title">
      <DialogTitle id="compose-title" sx={{ display: 'flex', alignItems: 'center', gap: 2, pr: 2 }}>
        <Box component="span" sx={{ flex: 1 }}>{start.mode === 'new' ? 'New message' : start.mode === 'all' ? 'Reply all' : 'Reply'}</Box>
        <IconButton onClick={onClose} disabled={sending} aria-label="Close" sx={{ width: 44, height: 44 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {draftState === 'loading' && <Box sx={{ p: 6, display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {draftState === 'error' && <Alert severity="error">Could not start the reply. Close this and try again.</Alert>}
        {draftState === 'ready' && (
          <Stack spacing={3}>
            {identities.length > 1 && (
              <TextField select label="From" size="small" value={identityId} onChange={(e) => setIdentityId(e.target.value)} disabled={fieldsOff}>
                {identities.map((i) => <MenuItem key={i.id} value={i.id}>{i.name ? `${i.name} <${i.address}>` : i.address}</MenuItem>)}
              </TextField>
            )}
            {identities.length === 1 && (
              <Typography variant="body2" color="text.secondary">From {identities[0].address}</Typography>
            )}
            <TextField label="To" size="small" value={to} onChange={(e) => setTo(e.target.value)} disabled={fieldsOff}
              inputProps={{ inputMode: 'email', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }} helperText="Separate addresses with commas" />
            <TextField label="Cc" size="small" value={cc} onChange={(e) => setCc(e.target.value)} disabled={fieldsOff}
              inputProps={{ inputMode: 'email', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }} />
            <TextField label="Subject" size="small" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={fieldsOff} inputProps={{ maxLength: 998 }} />
            <TextField label="Message" value={text} onChange={(e) => setText(e.target.value)} disabled={fieldsOff} multiline minRows={phone ? 10 : 12} />
            {footer && (
              <Box aria-label="Footer added when sent" sx={{ borderLeft: 2, borderColor: 'divider', pl: 2 }}>
                <Typography variant="caption" color="text.secondary" component="div">Added when sent:</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-word' }}>{footer}</Typography>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      {result && (
        <Box sx={{ px: 3, pt: 2 }} role="status">
          <Alert severity={severity}>{outcomeText(result)}</Alert>
          {locked && (
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
              This message is locked as it was sent, so pressing Send again can never send it twice.
            </Typography>
          )}
        </Box>
      )}
      {replaced && !result && (
        <Box sx={{ px: 3, pt: 2 }}>
          <Alert severity="warning">This is now a new message. The earlier one may already have gone out.</Alert>
        </Box>
      )}
      <DialogActions sx={{ px: 3, py: 2 }}>
        {locked && <Button onClick={editAsNew} disabled={sending}>Edit as a new message</Button>}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={sending}>{result?.outcome === 'sent' ? 'Close' : 'Cancel'}</Button>
        <Button variant="contained" onClick={send} disabled={sending || draftState !== 'ready' || result?.outcome === 'sent' || result?.outcome === 'off'}
          startIcon={sending ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
          {sending ? 'Sending…' : locked ? 'Send again' : 'Send'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
