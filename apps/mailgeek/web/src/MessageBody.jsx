import React from 'react';
import { Box } from '@mui/material';

/**
 * The message body. HTML arrives already sanitized with its own CSP
 * (INBOX_SPEC §4.2) and is shown ONLY in a sandboxed srcdoc iframe: no
 * scripts, no same-origin, so it can't touch this page or its cookies.
 * The two popup tokens let links open in a new tab.
 *
 * Without allow-same-origin the page can't measure the frame's content, so
 * the frame takes the rest of the screen and scrolls inside itself.
 */
export const IFRAME_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';

export default function MessageBody({ html, text }) {
  if (html) {
    return (
      <Box
        component="iframe"
        title="Message"
        sandbox={IFRAME_SANDBOX}
        referrerPolicy="no-referrer"
        srcDoc={html}
        sx={{
          width: '100%',
          height: 'calc(100vh - 220px)',
          '@supports (height: 100dvh)': { height: 'calc(100dvh - 220px)' },
          minHeight: 360,
          border: 0,
          bgcolor: '#fff',
          borderRadius: 1,
          display: 'block',
        }}
      />
    );
  }
  return (
    <Box sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '0.95rem', lineHeight: 1.5 }}>
      {text || '(empty message)'}
    </Box>
  );
}
