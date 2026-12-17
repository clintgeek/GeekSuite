/**
 * /open?u=<story url>[&t=<headline>][&s=next|failed] — "try in order".
 *
 *   1. ask the backend about the publisher's own page (POST /api/probe);
 *      open → go straight there (replace, so Back skips this page);
 *   2. blocked → removepaywall.com. Before leaving, THIS history entry is
 *      rewritten to s=next, so Back from removepaywall lands on "didn't work?";
 *   3. "Try archivebuttons" copies the story link (that site has no deep link:
 *      paste it into its box), rewrites the entry to s=failed, and goes there;
 *   4. s=failed: "Couldn't get past this one", with the original link.
 *
 * Nothing here can see whether removepaywall or archivebuttons worked (they
 * are other sites); the reader's Back button is the "it didn't" signal. If the
 * check itself can't run (offline, rate limited), the original opens: the
 * reader is never stranded here.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, Link, Typography } from '@mui/material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useToast } from '@geeksuite/ui';
import { newsApi } from '../bootstrapUser';
import { GOTHIC, SERIF } from '../theme/theme';
import { ARCHIVEBUTTONS, REMOVEPAYWALL, archiveButtonsUrl, hostOf, removePaywallUrl, tryInOrderPath } from '../utils/tryInOrder';
import { pageNavigation } from '../utils/openUrl';

const isWebUrl = (s) => /^https?:\/\//i.test(s ?? '') && !!hostOf(s);

export const copyText = (text) => (navigator.clipboard?.writeText ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard')));

export default function OpenStoryView() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { notify } = useToast();
  const url = params.get('u') ?? '';
  const title = params.get('t') ?? '';
  const step = params.get('s') ?? '';
  const [phase, setPhase] = useState('checking');
  const ran = useRef(false);
  const host = hostOf(url);

  useEffect(() => {
    if (step || ran.current || !isWebUrl(url)) return undefined;
    ran.current = true;
    let live = true;
    const go = (to) => live && pageNavigation.replace(to);
    newsApi
      .post('/probe', { url })
      .then((res) => {
        if (res.data?.verdict !== 'blocked') return go(url);
        setPhase('trying');
        // The entry Back returns to: "didn't work?"
        navigate(tryInOrderPath(url, { title, step: 'next' }), { replace: true });
        return go(removePaywallUrl(url));
      })
      .catch(() => go(url));
    return () => {
      live = false;
    };
  }, [url, title, step, navigate]);

  const nextStep = async () => {
    try {
      await copyText(url);
      notify('Link copied. Paste it into archivebuttons.');
    } catch {
      /* the link is shown below to copy by hand */
    }
    navigate(tryInOrderPath(url, { title, step: 'failed' }), { replace: true });
    pageNavigation.assign(archiveButtonsUrl);
  };

  const shell = (children) => (
    <Box data-testid="open-story" data-step={step || phase} sx={{ maxWidth: 560, mx: 'auto', py: 8, px: 3 }}>
      {children}
    </Box>
  );
  const head = (text) => (
    <Typography component="h1" sx={{ fontFamily: SERIF, fontSize: '1.5rem', lineHeight: 1.2, mb: 2 }}>
      {text}
    </Typography>
  );
  const body = (text) => (
    <Typography sx={{ fontFamily: GOTHIC, color: 'text.secondary', mb: 3, overflowWrap: 'anywhere' }}>{text}</Typography>
  );
  const original = (label = 'Open the original anyway') => (
    <Link href={url} rel="noreferrer" data-testid="open-original" underline="always" sx={{ fontFamily: GOTHIC, minHeight: 44, display: 'inline-flex', alignItems: 'center' }}>
      {label}
    </Link>
  );

  if (!isWebUrl(url)) {
    return shell(
      <>
        {head('That link can’t be opened')}
        {body('It doesn’t look like a web address.')}
        <Button onClick={() => navigate('/', { replace: true })}>Back to NewsGeek</Button>
      </>,
    );
  }
  if (step === 'next') {
    return shell(
      <>
        {head('Still walled?')}
        {body(`${REMOVEPAYWALL} didn’t get you in. ${ARCHIVEBUTTONS} lists several archive sites. I’ll copy the link; paste it in its box.`)}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 3, alignItems: 'center' }}>
          <Button variant="contained" onClick={nextStep} data-testid="try-archivebuttons" sx={{ minHeight: 44 }}>
            Try archivebuttons
          </Button>
          {original()}
        </Box>
      </>,
    );
  }
  if (step === 'failed') {
    return shell(
      <>
        {head('Couldn’t get past this one')}
        {body(`${host} wouldn’t open it, and neither would the free copies. Some pieces just aren’t available.`)}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 3, alignItems: 'center' }}>
          {original('Open the original')}
          <Button color="inherit" onClick={() => copyText(url).then(() => notify('Link copied.'), () => {})} sx={{ minHeight: 44 }}>
            Copy link
          </Button>
        </Box>
      </>,
    );
  }
  return shell(
    <>
      {head(phase === 'trying' ? 'That one’s behind a paywall' : `Checking ${host}…`)}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <CircularProgress size={20} aria-label="Working" />
        <Typography sx={{ fontFamily: GOTHIC, color: 'text.secondary' }}>
          {phase === 'trying' ? `Trying ${REMOVEPAYWALL}…` : 'Seeing if it opens.'}
        </Typography>
      </Box>
      <Box sx={{ mt: 3 }}>{original()}</Box>
    </>,
  );
}
