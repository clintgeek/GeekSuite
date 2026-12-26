/**
 * Compose (SENDING_SPEC §3–§6), basic on purpose (Chef #3776): From, To, Cc,
 * Bcc (hidden until asked for), Subject, body and file attachments. Reply and
 * reply-all start from GET /api/send/draft, which picks the identity, fills
 * the recipients and says whether a footer goes on. Forward starts from the
 * open message, and takes only its From pick from that same draft call: its text is quoted in the body and the SERVER re-attaches the
 * original's attachments (§4), so they are never downloaded to this device.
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
import AttachFileIcon from '@mui/icons-material/AttachFile';
import { checkAttachments, isFinal, newClientId, outcomeText, toAttachment } from './sendClient.js';
import { addressLine } from './format.js';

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

/**
 * A subject taken from a received message, safe to pre-fill: line breaks and
 * other control characters become one space. The server refuses them outright
 * (header_injection), so without this a reply or forward could not be sent
 * until the person found and removed a character they cannot see.
 */
function oneLine(subject) {
  // eslint-disable-next-line no-control-regex
  return String(subject || '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

export function replySubject(subject) {
  const s = oneLine(subject);
  return /^re:/i.test(s) ? s : `Re: ${s}`.trim();
}

export function forwardSubject(subject) {
  const s = oneLine(subject);
  return /^fwd?:/i.test(s) ? s : `Fwd: ${s}`.trim();
}

/** Plain text of a message that only came as HTML. Parsed inertly: nothing in it runs or loads. */
function htmlToText(html) {
  try {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    doc.querySelectorAll('script, style, head').forEach((n) => n.remove());
    return (doc.body?.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return '';
  }
}

/** The body a forward starts with: room to write, then the original, quoted as text. */
export function forwardText(message) {
  if (!message) return '';
  const head = [
    '---------- Forwarded message ----------',
    message.from?.length ? `From: ${addressLine(message.from)}` : '',
    message.date ? `Date: ${new Date(message.date).toLocaleString()}` : '',
    `Subject: ${message.subject || ''}`,
    message.to?.length ? `To: ${addressLine(message.to)}` : '',
    message.cc?.length ? `Cc: ${addressLine(message.cc)}` : '',
  ].filter(Boolean);
  const body = (message.text || '').trim() || htmlToText(message.html);
  return `\n\n${head.join('\n')}\n\n${body}\n`;
}

const fileSize = (n) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// After these outcomes the server may hold this clientId with THIS content, so
// the form stays exactly as it was tried until the person chooses otherwise.
const LOCKING = new Set(['uncertain', 'unconfirmed']);
// After these nothing went out and the id was refused for good: a new id is right.
const NEW_ID_AFTER = new Set(['failed']);

/**
 * @param {{
 *   start: { mode: 'new' }
 *     | { mode: 'reply' | 'all', folder: string, uid: number, subject?: string }
 *     | { mode: 'forward', folder: string, uid: number, subject?: string, message?: object },
 *   identities: { id: string, address: string, name?: string }[],
 *   client: ReturnType<import('./sendClient.js').createSendClient>,
 *   onClose: () => void,
 *   onSent: (result: object) => void,
 * }} props
 */
export default function Compose({ start, identities, client, onClose, onSent }) {
  const phone = !useMediaQuery('(min-width:900px)');
  const isReply = start.mode === 'reply' || start.mode === 'all';
  const isForward = start.mode === 'forward';
  const [clientId, setClientId] = React.useState(() => newClientId());
  const [identityId, setIdentityId] = React.useState(identities[0]?.id || '');
  const [to, setTo] = React.useState('');
  const [cc, setCc] = React.useState('');
  const [bcc, setBcc] = React.useState('');
  const [showBcc, setShowBcc] = React.useState(false);
  const [subject, setSubject] = React.useState(isReply ? replySubject(start.subject) : isForward ? forwardSubject(start.subject) : '');
  const [text, setText] = React.useState(() => (isForward ? forwardText(start.message) : ''));
  const [files, setFiles] = React.useState([]); // File objects, read only when Send is pressed
  const [fileError, setFileError] = React.useState(null); // an `invalid` code from checkAttachments
  const fileInput = React.useRef(null);
  const busy = React.useRef(false);
  const [footer, setFooter] = React.useState(null);
  const [draftState, setDraftState] = React.useState(isReply || isForward ? 'loading' : 'ready'); // loading | ready | error
  const [sending, setSending] = React.useState(false);
  const [result, setResult] = React.useState(null);
  const [tried, setTried] = React.useState(null); // the exact payload last posted under clientId
  const [replaced, setReplaced] = React.useState(false);

  React.useEffect(() => {
    if (!isReply && !isForward) return undefined;
    let alive = true;
    if (isForward) {
      // A forward takes ONLY the From pick from the draft: the identity the
      // original arrived at. Never its recipients, and no footer (the server
      // adds none to a forward). If the pick cannot be read, the forward still
      // opens, on the first identity.
      client.draft(start.folder, start.uid)
        .then((d) => { if (alive && d?.identityId && identities.some((i) => i.id === d.identityId)) setIdentityId(d.identityId); })
        .catch(() => {})
        .finally(() => alive && setDraftState('ready'));
      return () => { alive = false; };
    }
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

  const addFiles = (picked) => {
    const next = [...files, ...Array.from(picked || [])];
    const code = checkAttachments(next);
    setFileError(code);
    if (!code) setFiles(next); // all or nothing: a refused pick adds no file
  };
  const removeFile = (index) => {
    setFiles(files.filter((_, i) => i !== index));
    setFileError(null);
  };

  const send = async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      let id = clientId;
      let payload = tried;
      if (!locked) {
        // Read the files BEFORE anything is posted: a file that cannot be read
        // stops here, with nothing sent and the id unused.
        let attachments = [];
        try {
          attachments = await Promise.all(files.map(toAttachment));
        } catch {
          setResult({ clientId: id, outcome: 'invalid', code: 'bad_attachment' });
          return;
        }
        if (result && NEW_ID_AFTER.has(result.outcome)) {
          id = newClientId();
          setClientId(id);
        }
        payload = {
          clientId: id,
          identityId,
          to: parseRecipients(to),
          cc: parseRecipients(cc),
          bcc: parseRecipients(bcc),
          subject,
          text,
          ...(isReply ? { inReplyTo: { folder: start.folder, uid: start.uid } } : {}),
          ...(isForward ? { forward: { folder: start.folder, uid: start.uid } } : {}),
          ...(attachments.length ? { attachments } : {}),
        };
      }
      setTried(payload);
      const out = await client.send(payload);
      setResult(out);
      if (isFinal(out)) onSent(out);
    } finally {
      busy.current = false;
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
        <Box component="span" sx={{ flex: 1 }}>{start.mode === 'new' ? 'New message' : isForward ? 'Forward' : start.mode === 'all' ? 'Reply all' : 'Reply'}</Box>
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
            {showBcc ? (
              <TextField label="Bcc" size="small" value={bcc} onChange={(e) => setBcc(e.target.value)} disabled={fieldsOff} autoFocus
                inputProps={{ inputMode: 'email', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }} helperText="Hidden from the other recipients" />
            ) : (
              <Box><Button size="small" onClick={() => setShowBcc(true)} disabled={fieldsOff} sx={{ minHeight: 44 }}>Add Bcc</Button></Box>
            )}
            <TextField label="Subject" size="small" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={fieldsOff} inputProps={{ maxLength: 998 }} />
            <TextField label="Message" value={text} onChange={(e) => setText(e.target.value)} disabled={fieldsOff} multiline minRows={phone ? 10 : 12} />
            <Box>
              <input ref={fileInput} type="file" multiple hidden aria-label="Choose files to attach" disabled={fieldsOff}
                onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              <Button size="small" startIcon={<AttachFileIcon />} onClick={() => fileInput.current?.click()} disabled={fieldsOff} sx={{ minHeight: 44 }}>
                Attach files
              </Button>
              {files.length > 0 && (
                <Stack component="ul" aria-label="Attachments" spacing={0} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                  {files.map((f, i) => (
                    <Stack component="li" key={`${i}:${f.name}`} direction="row" alignItems="center" spacing={1}>
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>
                        {f.name} <Typography component="span" variant="caption" color="text.secondary">{fileSize(f.size)}</Typography>
                      </Typography>
                      <IconButton onClick={() => removeFile(i)} disabled={fieldsOff} aria-label={`Remove ${f.name}`} sx={{ width: 44, height: 44 }}><CloseIcon fontSize="small" /></IconButton>
                    </Stack>
                  ))}
                </Stack>
              )}
              {isForward && start.message?.attachments?.length > 0 && (
                <Typography variant="caption" color="text.secondary" component="div" sx={{ wordBreak: 'break-word' }}>
                  Sent along from the original: {start.message.attachments.map((a) => a.filename || 'attachment').join(', ')}
                </Typography>
              )}
              {fileError && <Alert severity="error" sx={{ mt: 1 }}>{outcomeText({ outcome: 'invalid', code: fileError })}</Alert>}
            </Box>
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
