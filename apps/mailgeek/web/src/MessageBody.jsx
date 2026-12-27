import React from 'react';
import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useAirmail } from './theme/airmail.js';
import { linkParts, quoteBlocks } from './linkify.js';

/**
 * The message body. HTML arrives already sanitized with its own CSP
 * (INBOX_SPEC §4.2) and is shown ONLY in a sandboxed srcdoc iframe: no
 * scripts, no same-origin, so it can't touch this page or its cookies.
 * The two popup tokens let links open in a new tab.
 *
 * Without allow-same-origin the page can't measure the frame's content, so
 * the frame takes the rest of the screen and scrolls inside itself.
 *
 * The frame is white in both modes: mail is written for a white page, and a
 * dark ground under it makes most of it unreadable. A hairline holds its edge.
 * At night the white is turned down a little (FRAME_DIM, plain CSS on the
 * frame from outside: the sandbox and the letter are untouched), so a full
 * white page is not a lamp in a dark room. Black on it still reads at 15:1.
 */
export const FRAME_DIM = 0.86;
export const IFRAME_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';

export default function MessageBody({ html, text, height }) {
  const a = useAirmail();
  const dark = useTheme().palette.mode === 'dark';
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
          // A measured height (the stacked reader pane) beats the screen guess.
          ...(height ? { height: `${height}px`, minHeight: 200 } : {
            height: 'calc(100vh - 240px)',
            '@supports (height: 100dvh)': { height: 'calc(100dvh - 240px)' },
            minHeight: 360,
          }),
          border: `1px solid ${a.rule}`,
          bgcolor: '#fff',
          ...(dark && { filter: `brightness(${FRAME_DIM})` }),
          borderRadius: '8px',
          display: 'block',
        }}
      />
    );
  }
  // Plain text: links become real links and quoted lines step back, as React
  // elements built from the text. Never as HTML: a letter cannot add markup.
  return (
    <Box sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: { xs: '1rem', sm: '0.9375rem' }, lineHeight: 1.6, color: a.ink, maxWidth: '72ch' }}>
      {text ? quoteBlocks(text).map((block, i) => (
        <Box
          key={i}
          data-quoted={block.quoted ? '' : undefined}
          sx={block.quoted ? { color: a.ink2, borderLeft: `3px solid ${a.rule}`, pl: '12px', my: '4px' } : undefined}
        >
          {block.lines.map((line, j) => (
            <React.Fragment key={j}>
              {j > 0 && '\n'}
              {linkParts(line).map((part, k) => (part.href
                ? <Box component="a" key={k} href={part.href} target="_blank" rel="noopener noreferrer" sx={{ color: a.accent, textDecorationThickness: '1px', textUnderlineOffset: '2px' }}>{part.text}</Box>
                : part.text))}
            </React.Fragment>
          ))}
          {/* A run that ends on an empty line: the box's edge would swallow it. */}
          {block.lines[block.lines.length - 1] === '' && '\n'}
        </Box>
      )) : '(empty message)'}
    </Box>
  );
}
