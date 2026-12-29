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
 *
 * Drafts (DRAFTS_SPEC §4, §8, §10), only when the server says DRAFTS is on
 * (the `drafts` prop; null = today's behaviour exactly): every edit goes to a
 * local copy on this device and, 3 seconds after the last one, to the
 * mailbox's Drafts folder. The draft has its own `draftId`, which outlives a
 * changed clientId. Picked files are never part of a draft.
 */
import React from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, InputBase, MenuItem, Select, Slide, Stack, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import SendIcon from '@mui/icons-material/Send';
import { useBackToClose } from '@geeksuite/ui';
import { AirmailStripe } from './Postmark.jsx';
import { SANS, SERIF, useAirmail } from './theme/airmail.js';
import { checkAttachments, isFinal, newClientId, outcomeText, toAttachment } from './sendClient.js';
import { createAutosave, statusText } from './draftClient.js';
import { addressLine } from './format.js';
import { useComposeScreen } from './layout.js';
import RecipientField from './RecipientField.jsx';
import { LOOKS_LIKE_ADDRESS, formatRecipients, parseRecipients } from './recipients.js';
import { SIGNATURE_MAX, swapSignature, withSignature } from './signature.js';

/**
 * Which recipient lines a refused send points at: a list of 'to' | 'cc' | 'bcc'.
 * The server says only that some address is bad, not which, so the lines are
 * found here: each one holding an entry that does not look like an address.
 * When none stands out (the server is stricter than this look), every line
 * with something in it is marked, since any could be the one. Nobody to send
 * to at all is To's to fix.
 */
export function recipientErrors(code, fields) {
  if (code === 'no_recipients') return ['to'];
  if (code !== 'bad_recipient') return [];
  const keys = ['to', 'cc', 'bcc'];
  const odd = keys.filter((k) => parseRecipients(fields?.[k]).some((r) => !LOOKS_LIKE_ADDRESS.test(r.address)));
  if (odd.length) return odd;
  const filled = keys.filter((k) => String(fields?.[k] || '').trim());
  return filled.length ? filled : ['to'];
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
export function htmlToText(html) {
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

/**
 * The body a reply starts with (SENDING_SPEC: "a reply quotes the original as
 * text"): room to write, then who wrote it and when, then the original with
 * "> " before every line. Nothing when the original cannot be read.
 */
export function replyText(message) {
  if (!message) return '';
  const body = (message.text || '').trim() || htmlToText(message.html);
  if (!body) return '';
  const who = addressLine(message.from || []);
  const when = message.date ? new Date(message.date).toLocaleString() : '';
  const lead = who && when ? `On ${when}, ${who} wrote:` : who ? `${who} wrote:` : when ? `On ${when}:` : 'Original message:';
  const quoted = body.split('\n').map((line) => (line.startsWith('>') ? `>${line}` : line ? `> ${line}` : '>')).join('\n');
  return `\n\n${lead}\n${quoted}\n`;
}

const fileSize = (n) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// After these outcomes the server may hold this clientId with THIS content, so
// the form stays exactly as it was tried until the person chooses otherwise.
const LOCKING = new Set(['uncertain', 'unconfirmed']);
// After these nothing went out and the id was refused for good: a new id is right.
const NEW_ID_AFTER = new Set(['failed']);
// After these nothing went out and nothing is in doubt, so draft saving carries on.
const SAVING_RESUMES = new Set(['invalid', 'rate_limited', 'signed_out', 'off', 'failed']);

/** Where a Compose starts from: the form's first values and what the message refers to. */
function startingPoint(start, identities) {
  const known = (id) => (identities.some((i) => i.id === id) ? id : identities[0]?.id || '');
  const base = {
    // A new letter may start with someone to write to (an unsubscribe by mail: DAILY_USE_SPEC D3).
    draftId: newClientId(), identityId: identities[0]?.id || '', to: start.mode === 'new' && start.to ? String(start.to) : '', cc: '', bcc: '',
    subject: start.mode === 'new' && start.subject ? String(start.subject) : '', text: '',
    inReplyTo: null, forward: null, replaces: null, replacesMessageId: null, held: [], replyGone: false, closed: null,
  };
  // A letter begun here starts with the identity's signature (D5). A draft has whatever it was saved with.
  const sig = identities[0]?.signature || '';
  if (start.mode === 'new') return { ...base, text: withSignature('', sig) };
  if (start.mode === 'reply' || start.mode === 'all') {
    return { ...base, subject: replySubject(start.subject), text: withSignature(replyText(start.message), sig), inReplyTo: { folder: start.folder, uid: start.uid } };
  }
  if (start.mode === 'forward') {
    return { ...base, subject: forwardSubject(start.subject), text: withSignature(forwardText(start.message), sig), forward: { folder: start.folder, uid: start.uid } };
  }
  if (start.mode === 'draft') { // opened from the Drafts folder (GET /api/drafts/open)
    const d = start.draft;
    return {
      ...base,
      draftId: d.draftId,
      identityId: known(d.identityId),
      to: formatRecipients(d.to),
      cc: formatRecipients(d.cc),
      bcc: formatRecipients(d.bcc),
      subject: d.subject || '',
      text: d.text || htmlToText(d.html),
      inReplyTo: d.inReplyTo || null,
      replaces: d.replaces || null,
      replacesMessageId: d.replacesMessageId || null,
      held: (d.attachments || []).map((a) => a.filename || 'attachment'),
      replyGone: d.replyGone === true,
      closed: d.closed || null,
    };
  }
  if (start.mode === 'restored') { // a local copy the server never confirmed (§10)
    const f = start.record.fields || {};
    return {
      ...base,
      draftId: start.record.draftId,
      identityId: known(f.identityId),
      to: formatRecipients(f.to),
      cc: formatRecipients(f.cc),
      bcc: formatRecipients(f.bcc),
      subject: f.subject || '',
      text: f.text || '',
      inReplyTo: f.inReplyTo || null,
      forward: f.forward || null,
      replaces: f.replaces || null,
      replacesMessageId: f.replacesMessageId || null,
    };
  }
  return base;
}

/** On a phone the compose sheet comes up from the bottom, like paper slid onto the desk. */
const SlideUp = React.forwardRef(function SlideUp(props, ref) {
  return <Slide direction="up" ref={ref} {...props} />;
});

const hint = { mt: '8px', fontSize: '0.75rem', lineHeight: 1.4, wordBreak: 'break-word' };

/**
 * One line of the letter's heading: a label, its field, and a hairline under
 * both. The whole line shows focus (the label turns airmail blue and the
 * hairline thickens), so the bare input inside draws no ring of its own.
 */
function Line({ a, label, htmlFor, labelId, end, error = false, children }) {
  return (
    <Box data-error={error ? '' : undefined} sx={{
      display: 'flex', alignItems: 'center', gap: '8px', minHeight: 48, px: { xs: '16px', md: '24px' },
      borderBottom: `1px solid ${a.rule}`, color: a.ink, fontSize: { xs: '1rem', sm: '0.9375rem' },
      transition: 'box-shadow 150ms ease',
      '&:focus-within': { boxShadow: `inset 0 -2px 0 ${a.accent}` },
      '&:focus-within > label': { color: a.accent },
      // The line a refused send points at (F23): the error colour wins, focused or not.
      ...(error && { boxShadow: `inset 0 -2px 0 ${a.error}`, '&:focus-within': { boxShadow: `inset 0 -2px 0 ${a.error}` }, '& > label, &:focus-within > label': { color: a.error } }),
      '& .MuiInputBase-root': { flex: 1, minWidth: 0, color: 'inherit', fontSize: 'inherit' },
      '& input': { py: '10px' },
      '& input:focus-visible': { outline: 'none' },
      '& input::placeholder': { color: a.ink2, opacity: 1 },
    }}>
      <Box component="label" htmlFor={htmlFor} id={labelId} sx={{ flexShrink: 0, minWidth: 56, fontSize: '0.875rem', color: a.ink2, transition: 'color 150ms ease' }}>{label}</Box>
      {children}
      {end}
    </Box>
  );
}

const TITLES = { new: 'New message', reply: 'Reply', all: 'Reply all', forward: 'Forward', draft: 'Draft', restored: 'Draft' };

/**
 * @param {{
 *   start: { mode: 'new' }
 *     | { mode: 'reply' | 'all', folder: string, uid: number, subject?: string }
 *     | { mode: 'forward', folder: string, uid: number, subject?: string, message?: object }
 *     | { mode: 'draft', draft: object }      what GET /api/drafts/open answered
 *     | { mode: 'restored', record: { draftId: string, fields: object, updatedAt: number } },
 *   identities: { id: string, address: string, name?: string }[],
 *   client: ReturnType<import('./sendClient.js').createSendClient>,
 *   onClose: () => void,
 *   onSent: (result: object) => void,
 *   drafts?: { client: ReturnType<import('./draftClient.js').createDraftClient>, local: ReturnType<import('./localDrafts.js').createLocalDrafts> } | null,
 * }} props
 */
/**
 * `undoMs` (DAILY_USE_SPEC D8): how long Send waits before anything is posted.
 * In that time the compose is out of sight and `onHold({ undo, ms })` lets the
 * owner offer Undo; `onHold({ ms: 0 })` says the wait is over and the letter
 * is going; `onHold(null)` says the compose is back or done. 0: no wait.
 */
export default function Compose({ start, identities, client, onClose, onSent, drafts = null, suggest, undoMs = 0, onHold, onSignature }) {
  const { sheet: phone, short } = useComposeScreen();
  const a = useAirmail();
  const isReply = start.mode === 'reply' || start.mode === 'all';
  const isForward = start.mode === 'forward';
  const [from] = React.useState(() => startingPoint(start, identities));
  const [clientId, setClientId] = React.useState(() => newClientId());
  const [identityId, setIdentityId] = React.useState(from.identityId);
  const [to, setTo] = React.useState(from.to);
  const [cc, setCc] = React.useState(from.cc);
  const [bcc, setBcc] = React.useState(from.bcc);
  const [showBcc, setShowBcc] = React.useState(Boolean(from.bcc));
  const [subject, setSubject] = React.useState(from.subject);
  const [text, setText] = React.useState(from.text);
  // What the message refers to. `replaces` (a draft from another mail client)
  // is dropped by "Edit as a new message", like the draftId.
  const [refs, setRefs] = React.useState({ inReplyTo: from.inReplyTo, forward: from.forward, replaces: from.replaces, replacesMessageId: from.replacesMessageId });
  const [draftId, setDraftId] = React.useState(from.draftId);
  const [saveStatus, setSaveStatus] = React.useState({ kind: 'idle' });
  const [confirm, setConfirm] = React.useState(null); // 'files' | 'discard' | 'unsent'
  const [discardFailed, setDiscardFailed] = React.useState(false);
  const touched = React.useRef(start.mode === 'draft' || start.mode === 'restored');
  // The form as it stands right now (state lags one render behind a keystroke).
  const form = React.useRef({ identityId: from.identityId, to: from.to, cc: from.cc, bcc: from.bcc, subject: from.subject, text: from.text });
  // The form as the app filled it in (the reply's recipients arrive later):
  // what "nothing typed yet" looks like for this compose.
  const filled = React.useRef({ to: from.to, cc: from.cc, bcc: from.bcc, subject: from.subject, text: from.text });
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

  /** The draft as PUT /api/drafts takes it: fields only, never a picked file. */
  const draftFields = (f, r = refs) => ({
    identityId: f.identityId,
    to: parseRecipients(f.to),
    cc: parseRecipients(f.cc),
    bcc: parseRecipients(f.bcc),
    subject: f.subject,
    text: f.text,
    ...(r.inReplyTo ? { inReplyTo: r.inReplyTo } : {}),
    ...(r.forward ? { forward: r.forward } : {}),
    ...(r.replaces ? { replaces: r.replaces, replacesMessageId: r.replacesMessageId } : {}),
  });

  // One autosave per draftId. Nothing is saved until the person edits something.
  const autosave = React.useMemo(
    () => (drafts ? createAutosave({ draftId, client: drafts.client, local: drafts.local, onStatus: setSaveStatus }) : null),
    [drafts, draftId],
  );
  /** A field the person changed: update the form, and let the draft follow. */
  const edit = (key, setter) => (value) => {
    setter(value);
    form.current = { ...form.current, [key]: value };
    touched.current = true;
    autosave?.edited(draftFields(form.current));
  };
  /** A value the app filled in (the reply's recipients): not an edit, so not a reason to save. */
  const prefill = (key, setter, value) => {
    setter(value);
    form.current = { ...form.current, [key]: value };
    if (key in filled.current) filled.current = { ...filled.current, [key]: value };
  };

  // The signature follows the From identity (D5), where it still stands as it
  // was put in. `how` is `edit` (the person picked) or `prefill` (the app did).
  const signatureOf = (id) => identities.find((i) => i.id === id)?.signature || '';
  const setBody = (value) => {
    if (value === form.current.text) return;
    // An untouched letter stays untouched: the app's own change is not the person's edit.
    if (form.current.text === filled.current.text) prefill('text', setText, value); else edit('text', setText)(value);
  };
  const changeIdentity = (id, how) => {
    const was = form.current.identityId;
    how('identityId', setIdentityId, id);
    setBody(swapSignature(form.current.text, signatureOf(was), signatureOf(id)));
  };
  // Editing the signature itself, from here.
  const [sigOpen, setSigOpen] = React.useState(false);
  const [sigText, setSigText] = React.useState('');
  const [sigState, setSigState] = React.useState('idle'); // idle | saving | failed
  const openSignature = () => { setSigText(signatureOf(form.current.identityId)); setSigState('idle'); setSigOpen(true); };
  const saveSig = async () => {
    const id = form.current.identityId;
    const was = signatureOf(id);
    setSigState('saving');
    try {
      const saved = await onSignature(id, sigText);
      setBody(swapSignature(form.current.text, was, saved));
      setSigOpen(false);
      setSigState('idle');
    } catch {
      setSigState('failed');
    }
  };

  React.useEffect(() => {
    if (!autosave) return undefined;
    // A restored local copy was typed by the person and never reached the server: it is saved again.
    if (start.mode === 'restored') autosave.edited(draftFields(form.current));
    const onHide = () => { if (document.visibilityState === 'hidden') autosave.flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  // draftFields reads the form through a ref.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autosave]);

  React.useEffect(() => {
    if (!isReply && !isForward) return undefined;
    let alive = true;
    if (isForward) {
      // A forward takes ONLY the From pick from the draft: the identity the
      // original arrived at. Never its recipients, and no footer (the server
      // adds none to a forward). If the pick cannot be read, the forward still
      // opens, on the first identity.
      client.draft(start.folder, start.uid)
        .then((d) => { if (alive && d?.identityId && identities.some((i) => i.id === d.identityId)) changeIdentity(d.identityId, prefill); })
        .catch(() => {})
        .finally(() => alive && setDraftState('ready'));
      return () => { alive = false; };
    }
    client.draft(start.folder, start.uid, { all: start.mode === 'all' })
      .then((d) => {
        if (!alive) return;
        if (d.identityId) changeIdentity(d.identityId, prefill);
        prefill('to', setTo, formatRecipients(d.to));
        prefill('cc', setCc, formatRecipients(d.cc));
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

  // Writing starts where the letter needs it (F12): a new message or a forward
  // has nobody to go to yet, so To; a reply, a draft or a restored copy has,
  // so the letter itself (a reply's caret goes above the quoted original, see
  // the body's onFocus). The fields are drawn once the compose is ready, and
  // the one that starts takes focus as it appears.
  const startInTo = start.mode === 'new' || start.mode === 'forward';
  const bodyInput = React.useRef(null);
  // `autoFocus` on the field does this as it is drawn. The dialog's focus trap
  // can take focus back to the dialog itself just after (it does whenever its
  // effect runs twice, as under React's StrictMode), so it is asked for once
  // more a moment later, unless the person is already in a field.
  React.useEffect(() => {
    if (draftState !== 'ready') return undefined;
    const timer = setTimeout(() => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
      (startInTo ? document.getElementById('compose-to') : bodyInput.current)?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [draftState, startInTo]);

  // A send refused for its recipients (F23): the line at fault (To, Cc or
  // Bcc; see recipientErrors) is marked and the first of them takes focus, so
  // the message above the buttons is not the only sign. The marks go as soon
  // as any of the three is edited.
  const [badLines, setBadLines] = React.useState([]);
  const setToError = (on) => { if (!on) setBadLines((prev) => (prev.length ? [] : prev)); };
  const toError = badLines.includes('to');
  React.useEffect(() => {
    const bad = result?.outcome === 'invalid' ? recipientErrors(result.code, form.current) : [];
    setBadLines(bad);
    if (bad.includes('bcc')) setShowBcc(true);
    if (bad.length) document.getElementById(`compose-${bad[0]}`)?.focus();
  }, [result]);

  // Undo send (D8). Send takes the compose off the screen and waits; nothing
  // has been posted. The wait ends by itself (send), by Undo (the compose
  // comes back as it was), or early when the app is hidden or the compose is
  // taken away: a letter the person sent is never left unsent.
  const [away, setAway] = React.useState(false);
  const holdEnd = React.useRef(null);
  const hold = () => new Promise((resolve) => {
    let over = false;
    let timer = null;
    const onHide = () => { if (document.visibilityState === 'hidden') end(true); };
    const onGone = () => end(true);
    function end(go) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onGone);
      holdEnd.current = null;
      if (go) onHold?.({ ms: 0 });
      resolve(go);
    }
    timer = setTimeout(() => end(true), undoMs);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onGone);
    holdEnd.current = end;
    setAway(true);
    onHold?.({ ms: undoMs, undo: () => end(false) });
  });
  React.useEffect(() => () => { holdEnd.current?.(true); }, []);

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
    // Saving stops the moment Send is pressed (§4). It carries on only if the
    // server then says nothing went out; the server's tombstone is the guarantee.
    autosave?.pause();
    let out = null;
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
          out = { clientId: id, outcome: 'invalid', code: 'bad_attachment' };
          setResult(out);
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
          ...(refs.inReplyTo ? { inReplyTo: refs.inReplyTo } : {}),
          ...(refs.forward ? { forward: refs.forward } : {}),
          ...(attachments.length ? { attachments } : {}),
          // The draft this send closes. A draft from another mail client that we
          // never saved is named by its UID and Message-ID as well ([N2]).
          ...(drafts ? { draftId } : {}),
          ...(drafts && refs.replaces ? { replaces: refs.replaces, replacesMessageId: refs.replacesMessageId } : {}),
        };
      }
      setTried(payload);
      if (undoMs > 0 && !locked) {
        const go = await hold();
        if (!go) { autosave?.resume(); return; } // Undo: nothing was posted, and the id is unused
      }
      out = await client.send(payload);
      setResult(out);
      if (isFinal(out)) {
        autosave?.stop();
        onSent(out);
      }
    } finally {
      if (out && SAVING_RESUMES.has(out.outcome)) autosave?.resume();
      busy.current = false;
      setSending(false);
      // Back on screen unless it went: undone, or the server said why not.
      if (!(out && isFinal(out))) { setAway(false); onHold?.(null); }
    }
  };

  const editAsNew = () => {
    setClientId(newClientId());
    setTried(null);
    setResult(null);
    setReplaced(true);
    if (drafts) {
      // A new message is a new draft too: the earlier one is closed on the server.
      autosave.stop();
      setRefs({ ...refs, replaces: null, replacesMessageId: null });
      setDraftId(newClientId());
      setSaveStatus({ kind: 'idle' });
    }
  };

  /** Close now: whatever is unsaved goes to the server on the way out (§4). */
  const closeNow = () => {
    autosave?.flush();
    onClose();
  };
  /** Something the person would lose: a changed field or a picked file. An untouched reply or forward is not. */
  const edited = () => files.length > 0
    || ['to', 'cc', 'bcc', 'subject', 'text'].some((key) => (form.current[key] || '') !== (filled.current[key] || ''));
  /**
   * Every way out but Send and Discard comes through here: Close, the X,
   * Escape, and the phone's Back. A click beside the dialog is not one of
   * them: it is too easy to do by accident with a letter half written.
   *   - Drafts on: the text is saved, so it closes; picked files are not in
   *     the draft, so closing with some attached asks first [N3].
   *   - Drafts off: nothing keeps the text, so closing with anything typed
   *     or attached asks first.
   */
  const requestClose = (event, reason) => {
    if (reason === 'backdropClick') return;
    if (result?.outcome === 'sent') closeNow();
    else if (drafts) { if (files.length > 0) setConfirm('files'); else closeNow(); }
    else if (edited()) setConfirm('unsent');
    else closeNow();
  };
  // The phone's Back is one more way out, never a way to leave the app with
  // the letter open (F1). With the question up, Back answers "keep writing".
  // Declining to close keeps the history entry, so the next Back asks again.
  useBackToClose(!away, () => {
    if (sending) return;
    if (confirm) setConfirm(null); else requestClose();
  });

  // Reload, a closed tab, a typed address: the browser asks before it throws
  // away what no draft holds (the same test as requestClose). The browser
  // shows its own words; nothing is asked for an untouched or sent letter.
  const wouldLose = React.useRef(() => false);
  wouldLose.current = () => result?.outcome !== 'sent' && (drafts ? files.length > 0 : edited());
  React.useEffect(() => {
    const warn = (event) => {
      if (!wouldLose.current()) return;
      event.preventDefault();
      event.returnValue = ''; // Chromium asks only when this is set
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const discard = async () => {
    setConfirm(null);
    setDiscardFailed(false);
    if (!touched.current) { // never edited, never saved: there is nothing on the server to remove
      autosave.stop();
      onClose();
      return;
    }
    autosave.pause();
    setSending(true);
    const ok = await drafts.client.discard(draftId, refs.replaces);
    setSending(false);
    if (ok) {
      autosave.stop();
      onClose();
    } else {
      autosave.resume();
      setDiscardFailed(true);
    }
  };
  const status = drafts ? statusText(saveStatus, { files: files.length }) : '';
  // The question keeps its wording while its dialog fades out.
  const asked = React.useRef(null);
  if (confirm) asked.current = confirm;
  const asking = confirm || asked.current;

  const severity = !result ? 'info'
    : result.outcome === 'sent' ? 'success'
      : result.outcome === 'uncertain' || result.outcome === 'unconfirmed' ? 'warning' : 'error';

  const mailInput = { inputMode: 'email', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false };
  // How many people are offered under a recipient line: fewer where the keyboard takes half the screen.
  const peopleRows = phone ? 4 : 8;
  const pad = { px: { xs: '16px', md: '24px' } };

  const sendButton = (
    <Button variant="contained" onClick={send} disabled={sending || draftState !== 'ready' || result?.outcome === 'sent' || result?.outcome === 'off'}
      startIcon={sending ? <CircularProgress size={16} color="inherit" /> : null} endIcon={sending ? null : <SendIcon />}
      sx={{ minHeight: 44, px: '20px', borderRadius: '22px', flexShrink: 0, whiteSpace: 'nowrap', fontFamily: SANS }}>
      {sending ? 'Sending…' : locked ? 'Send again' : 'Send'}
    </Button>
  );
  const editAsNewButton = locked && <Button onClick={editAsNew} disabled={sending}>Edit as a new message</Button>;
  const discardButton = drafts && !locked && result?.outcome !== 'sent' && (
    <Button color="inherit" onClick={() => setConfirm('discard')} disabled={sending || draftState !== 'ready'} sx={{ color: a.ink2 }}>Discard</Button>
  );
  const statusLine = status && (
    <Typography aria-label="Draft status" sx={{ px: '4px', flex: phone ? 1 : undefined, minWidth: 0, fontSize: '0.75rem', fontVariantNumeric: 'tabular-nums', color: saveStatus.kind === 'failed' || saveStatus.kind === 'too_long' ? a.warning : a.ink2 }}>
      {status}
    </Typography>
  );
  // The foot of the letter. On a phone Send and Close are in the title row, so
  // what is left is Discard and the draft's status, on one line with room to
  // spare (F21: at 390px the status used to push Send onto a row of its own);
  // with neither, there is no foot at all.
  const foot = phone ? ((editAsNewButton || discardButton || statusLine) ? (
    <DialogActions sx={{ pl: '8px', pr: pad.px, pt: '8px', pb: short ? '8px' : 'calc(8px + env(safe-area-inset-bottom))', flexWrap: 'wrap', justifyContent: 'flex-start', gap: '4px', borderTop: `1px solid ${a.rule}`, mt: '8px', flexShrink: 0, '& > :not(style) ~ :not(style)': { ml: 0 } }}>
      {editAsNewButton}
      {discardButton}
      {statusLine}
    </DialogActions>
  ) : null) : (
    <DialogActions sx={{ pl: { xs: '8px', md: '16px' }, pr: pad.px, pt: '8px', pb: '12px', flexWrap: 'wrap', gap: '4px', borderTop: `1px solid ${a.rule}`, mt: '8px', '& > :not(style) ~ :not(style)': { ml: 0 } }}>
      {editAsNewButton}
      {discardButton}
      {statusLine}
      <Box sx={{ flex: 1 }} />
      <Button onClick={requestClose} disabled={sending}>Close</Button>
      {sendButton}
    </DialogActions>
  );

  return (
    <Dialog open={!away} fullScreen={phone} fullWidth maxWidth="md" onClose={sending ? undefined : requestClose} aria-labelledby="compose-title"
      TransitionComponent={phone ? SlideUp : undefined}
      PaperProps={{ sx: { bgcolor: a.paper, color: a.ink, backgroundImage: 'none', overflow: 'hidden', ...(phone ? { pl: 'env(safe-area-inset-left)', pr: 'env(safe-area-inset-right)' } : { maxWidth: 760 }) } }}>
      {/* The edge of the envelope. */}
      <AirmailStripe sx={{ mt: phone ? 'env(safe-area-inset-top)' : 0 }} />
      {/* On a phone Send is up here, where the keyboard cannot cover it (F8), and the X on the left closes. */}
      <DialogTitle component="div" sx={{ display: 'flex', alignItems: 'center', gap: '8px', pl: phone ? '4px' : pad.px, pr: phone ? '12px' : '8px', py: '8px', fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem' }}>
        {phone && <IconButton onClick={requestClose} disabled={sending} aria-label="Close" sx={{ width: 44, height: 44, color: a.ink2 }}><CloseIcon /></IconButton>}
        <Box component="h2" id="compose-title" sx={{ flex: 1, minWidth: 0, m: 0, font: 'inherit', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{TITLES[start.mode] || TITLES.new}</Box>
        {phone ? sendButton : <IconButton onClick={requestClose} disabled={sending} aria-label="Close" sx={{ width: 44, height: 44, color: a.ink2 }}><CloseIcon /></IconButton>}
      </DialogTitle>
      <DialogContent sx={{ p: 0, borderTop: `1px solid ${a.rule}`, display: 'flex', flexDirection: 'column' }}>
        {draftState === 'loading' && <Box sx={{ p: '24px', display: 'grid', placeItems: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {draftState === 'error' && <Box sx={{ ...pad, py: '16px' }}><Alert severity="error">Could not start the reply. Close this and try again.</Alert></Box>}
        {draftState === 'ready' && (
          <>
            {(from.closed === 'sent' || from.replyGone) && (
              <Stack sx={{ ...pad, pt: '12px', gap: '8px' }}>
                {from.closed === 'sent' && (
                  <Alert severity="warning">This draft may already have been sent. Check Sent before you send it again.</Alert>
                )}
                {from.replyGone && (
                  <Alert severity="info">The message you were replying to is gone, so this will not be threaded.</Alert>
                )}
              </Stack>
            )}
            {identities.length > 1 && (
              <Line a={a} label="From" labelId="compose-from-label">
                <Select variant="standard" disableUnderline fullWidth labelId="compose-from-label" id="compose-from" value={identityId}
                  onChange={(e) => changeIdentity(e.target.value, (key, setter, value) => edit(key, setter)(value))} disabled={fieldsOff}
                  sx={{ fontSize: 'inherit', color: 'inherit', '& .MuiSelect-select': { py: '10px', minHeight: '24px !important' }, '& .MuiSelect-select:focus': { backgroundColor: 'transparent' } }}>
                  {identities.map((i) => <MenuItem key={i.id} value={i.id}>{i.name ? `${i.name} <${i.address}>` : i.address}</MenuItem>)}
                </Select>
              </Line>
            )}
            {identities.length === 1 && (
              // On the same label grid as the lines under it (F30); nothing to choose, so plain text.
              <Line a={a} label="From">
                <Typography sx={{ flex: 1, minWidth: 0, py: '10px', fontSize: 'inherit', color: a.ink2, wordBreak: 'break-word' }}>{identities[0].address}</Typography>
              </Line>
            )}
            <Line a={a} label="To" htmlFor="compose-to" error={toError}>
              <RecipientField id="compose-to" autoFocus={startInTo} value={to} onChange={(v) => { setToError(false); edit('to', setTo)(v); }} disabled={fieldsOff}
                placeholder="Name or address" invalid={toError} inputProps={mailInput} suggest={suggest} rows={peopleRows} />
            </Line>
            <Line a={a} label="Cc" htmlFor="compose-cc" error={badLines.includes('cc')}
              end={!showBcc && <Button size="small" onClick={() => setShowBcc(true)} disabled={fieldsOff} sx={{ minHeight: 44, mr: '-8px', flexShrink: 0, whiteSpace: 'nowrap' }}>Add Bcc</Button>}>
              <RecipientField id="compose-cc" value={cc} onChange={(v) => { setToError(false); edit('cc', setCc)(v); }} disabled={fieldsOff} invalid={badLines.includes('cc')} inputProps={mailInput} suggest={suggest} rows={peopleRows} />
            </Line>
            {showBcc && (
              <Line a={a} label="Bcc" htmlFor="compose-bcc" error={badLines.includes('bcc')}>
                <RecipientField id="compose-bcc" value={bcc} onChange={(v) => { setToError(false); edit('bcc', setBcc)(v); }} disabled={fieldsOff} autoFocus
                  placeholder="Hidden from the other recipients" invalid={badLines.includes('bcc')} inputProps={mailInput} suggest={suggest} rows={peopleRows} />
              </Line>
            )}
            <Line a={a} label="Subject" htmlFor="compose-subject">
              <InputBase id="compose-subject" fullWidth value={subject} onChange={(e) => edit('subject', setSubject)(e.target.value)} disabled={fieldsOff}
                inputProps={{ maxLength: 998 }} sx={{ fontWeight: 600, '& input': { minHeight: 44, boxSizing: 'border-box' } }} />
            </Line>
            <InputBase multiline fullWidth autoFocus={!startInTo} inputRef={bodyInput} minRows={phone ? 10 : 12} value={text} onChange={(e) => edit('text', setText)(e.target.value)} disabled={fieldsOff}
              // A reply or forward starts with the original under two empty lines: writing starts above it.
              onFocus={(e) => { if (!touched.current && filled.current.text.startsWith('\n\n') && e.target.value === filled.current.text) e.target.setSelectionRange?.(0, 0); }}
              placeholder="Write your message" inputProps={{ 'aria-label': 'Message' }}
              sx={{
                ...pad, py: '16px', alignItems: 'flex-start', flex: '1 0 auto', color: a.ink, fontSize: { xs: '1rem', sm: '0.9375rem' }, lineHeight: 1.6,
                '& textarea::placeholder': { color: a.ink2, opacity: 1 },
                '& textarea:focus-visible': { outline: 'none' }, // the caret is the indicator in the letter itself
                '&.Mui-focused': { boxShadow: `inset 3px 0 0 ${a.accent}` },
              }} />
            <Box sx={{ ...pad, pb: '16px' }}>
              <input ref={fileInput} type="file" multiple hidden aria-label="Choose files to attach" disabled={fieldsOff}
                onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              <Button size="small" variant="outlined" startIcon={<AttachFileIcon />} onClick={() => fileInput.current?.click()} disabled={fieldsOff} sx={{ minHeight: 44, borderRadius: '22px', px: '16px' }}>
                Attach files
              </Button>
              {onSignature && (
                <Button size="small" onClick={openSignature} disabled={fieldsOff} sx={{ minHeight: 44, borderRadius: '22px', px: '16px', ml: '8px', color: a.ink2 }}>
                  Signature…
                </Button>
              )}
              {files.length > 0 && (
                <Stack component="ul" aria-label="Attachments" sx={{ listStyle: 'none', p: 0, m: 0, mt: '8px', gap: '6px' }}>
                  {files.map((f, i) => (
                    <Stack component="li" key={`${i}:${f.name}`} direction="row" alignItems="center"
                      sx={{ gap: '8px', pl: '12px', border: `1px solid ${a.rule}`, borderRadius: '8px', bgcolor: a.sheet }}>
                      <AttachFileIcon sx={{ fontSize: 16, color: a.ink2, flexShrink: 0 }} />
                      <Typography sx={{ flex: 1, minWidth: 0, wordBreak: 'break-word', fontSize: '0.875rem' }}>
                        {f.name} <Typography component="span" sx={{ fontSize: '0.75rem', color: a.ink2 }}>{fileSize(f.size)}</Typography>
                      </Typography>
                      <IconButton onClick={() => removeFile(i)} disabled={fieldsOff} aria-label={`Remove ${f.name}`} sx={{ width: 44, height: 44, color: a.ink2 }}><CloseIcon fontSize="small" /></IconButton>
                    </Stack>
                  ))}
                </Stack>
              )}
              {drafts && files.length > 0 && (
                <Typography component="div" sx={{ ...hint, color: a.ink2 }}>
                  Attached files are added when you send. They are not saved in the draft.
                </Typography>
              )}
              {from.held.length > 0 && (
                <Typography component="div" sx={{ ...hint, color: a.ink2 }}>
                  Saved in the draft: {from.held.join(', ')}
                </Typography>
              )}
              {isForward && start.message?.attachments?.length > 0 && (
                <Typography component="div" sx={{ ...hint, color: a.ink2 }}>
                  Sent along from the original: {start.message.attachments.map((att) => att.filename || 'attachment').join(', ')}
                </Typography>
              )}
              {fileError && <Alert severity="error" sx={{ mt: '8px' }}>{outcomeText({ outcome: 'invalid', code: fileError })}</Alert>}
              {footer && (
                <Box aria-label="Footer added when sent" sx={{ mt: '16px', borderLeft: `2px solid ${a.rule}`, pl: '12px' }}>
                  <Typography component="div" sx={{ fontSize: '0.75rem', color: a.ink2 }}>Added when sent:</Typography>
                  <Typography sx={{ fontSize: '0.875rem', color: a.ink2, wordBreak: 'break-word' }}>{footer}</Typography>
                </Box>
              )}
            </Box>
          </>
        )}
        {/* Too little height to pin a foot under the letter: it follows the letter instead (F8). */}
        {phone && short && foot}
      </DialogContent>
      {result && (
        <Box sx={{ ...pad, pt: '8px' }} role="status">
          <Alert severity={severity}>{outcomeText(result)}</Alert>
          {locked && (
            <Typography component="div" sx={{ ...hint, color: a.ink2 }}>
              This message is locked as it was sent, so pressing Send again can never send it twice.
            </Typography>
          )}
        </Box>
      )}
      {replaced && !result && (
        <Box sx={{ ...pad, pt: '8px' }}>
          <Alert severity="warning">This is now a new message. The earlier one may already have gone out.</Alert>
        </Box>
      )}
      {discardFailed && (
        <Box sx={{ ...pad, pt: '8px' }}>
          <Alert severity="error">Could not discard the draft. It is still in Drafts. Try again.</Alert>
        </Box>
      )}
      {!(phone && short) && foot}
      <Dialog open={sigOpen} onClose={sigState === 'saving' ? undefined : () => setSigOpen(false)} fullWidth maxWidth="sm" aria-labelledby="compose-signature">
        <DialogTitle id="compose-signature">Signature</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ color: a.ink2, mb: '8px' }}>
            Added to letters you start from {identities.find((i) => i.id === identityId)?.address || 'this address'}, under a “-- ” line. Plain text.
          </Typography>
          <InputBase multiline fullWidth autoFocus minRows={4} maxRows={10} value={sigText} onChange={(e) => setSigText(e.target.value)} disabled={sigState === 'saving'}
            inputProps={{ 'aria-label': 'Signature', maxLength: SIGNATURE_MAX }}
            sx={{ p: '10px 12px', border: `1px solid ${a.border}`, borderRadius: '8px', color: a.ink, fontSize: { xs: '1rem', sm: '0.9375rem' }, lineHeight: 1.5, alignItems: 'flex-start', '&.Mui-focused': { borderColor: a.accent } }} />
          {sigState === 'failed' && <Alert severity="error" sx={{ mt: '8px' }}>Could not save the signature. Try again.</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSigOpen(false)} disabled={sigState === 'saving'} sx={{ minHeight: 44 }}>Cancel</Button>
          <Button onClick={saveSig} disabled={sigState === 'saving'} variant="contained" sx={{ minHeight: 44, borderRadius: '22px', px: '20px' }}>Save</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)} aria-labelledby="compose-confirm">
        <DialogTitle id="compose-confirm">{asking === 'discard' ? 'Discard this draft?' : asking === 'unsent' ? 'Discard this message?' : 'Close without the attached files?'}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {asking === 'discard'
              ? 'It moves to Trash.'
              : asking === 'unsent'
                ? 'It has not been sent and is not saved anywhere. Closing loses what you wrote.'
                : 'Attached files aren\u2019t saved in the draft. The text is kept; the files will need attaching again.'}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)}>Keep writing</Button>
          {asking === 'discard' && <Button color="error" onClick={discard}>Discard draft</Button>}
          {asking === 'unsent' && <Button color="error" onClick={() => { setConfirm(null); closeNow(); }}>Discard message</Button>}
          {asking === 'files' && <Button onClick={() => { setConfirm(null); closeNow(); }}>Close anyway</Button>}
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
