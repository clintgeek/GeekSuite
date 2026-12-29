import React from 'react';
import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useAirmail } from './theme/airmail.js';
import { linkParts, quoteBlocks } from './linkify.js';

/**
 * The message body. HTML arrives already sanitized with its own CSP
 * (INBOX_SPEC §4.2) and is shown ONLY in a sandboxed srcdoc iframe. The
 * sandbox never allows scripts, forms or navigating the app, so a letter
 * cannot run code; the two popup tokens let its links open in a new tab.
 *
 * allow-same-origin (Chef, 2026-12-28) is there for one thing: the page can
 * read how tall the letter is, so the frame is as tall as the letter and the
 * reader scrolls it like the rest of the page, not a box inside a box. It
 * must never be joined by allow-scripts: the two together would let a
 * letter's script reach the app.
 *
 * The frame is white in both modes: mail is written for a white page, and a
 * dark ground under it makes most of it unreadable. A hairline holds its edge.
 * At night the white is turned down a little (FRAME_DIM, plain CSS on the
 * frame from outside: the letter is untouched), so a full white page is not a
 * lamp in a dark room. Black on it still reads at 15:1.
 */
export const FRAME_DIM = 0.86;
export const IFRAME_SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox';
/** Room for a sideways scrollbar under a letter wider than the frame. */
const SIDEWAYS_BAR = 18;

/** How tall a letter's document is, in whole pixels; 0 when it cannot be read. */
export function letterHeight(doc) {
  const root = doc?.documentElement;
  if (!root) return 0;
  const tall = Math.ceil(root.getBoundingClientRect().height);
  if (!tall) return 0;
  return tall + (root.scrollWidth > root.clientWidth ? SIDEWAYS_BAR : 0);
}

/** A letter is never drawn smaller than this; past it, the frame scrolls sideways. */
export const MIN_SCALE = 0.4;

/** The letter's own edge (sanitize.js, .mg-body): what spills sideways swallows it on the right. */
const EDGE = 12;

/** How wide a letter asks to be, in pixels; 0 when it fits the frame it is in. */
export function letterWidth(doc) {
  const root = doc?.documentElement;
  if (!root) return 0;
  return root.scrollWidth > root.clientWidth + 1 ? root.scrollWidth + EDGE : 0;
}

/**
 * The scale that shows a letter `wide` pixels across whole in `room` pixels
 * (READING_SPEC R6): 1 when it fits or nothing is known, never above 1, and
 * never below MIN_SCALE.
 */
export function fitScale(wide, room) {
  if (!wide || !room || wide <= room) return 1;
  return Math.max(MIN_SCALE, room / wide);
}

/**
 * The letter's own size once it can be measured, kept current as pictures
 * arrive: how tall it is, how wide it asks to be (0 when it fits), and how
 * much room the page has for it.
 */
function useLetterFit(html) {
  const frame = React.useRef(null);
  const box = React.useRef(null);
  const [tall, setTall] = React.useState(0);
  const [wide, setWide] = React.useState(0);
  const [room, setRoom] = React.useState(0);
  const watch = React.useRef(null);
  const stop = () => { watch.current?.disconnect(); watch.current = null; };
  // A new letter is not the size of the last one.
  React.useEffect(() => { setTall(0); setWide(0); return stop; }, [html]);
  // The room changes when the phone turns or a pane is dragged.
  React.useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const read = () => setRoom(el.clientWidth || 0);
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [Boolean(html)]); // eslint-disable-line react-hooks/exhaustive-deps
  const onLoad = () => {
    stop();
    let doc = null;
    // A frame that cannot be read (an older sandbox) keeps the size it was given.
    try { doc = frame.current?.contentDocument || null; } catch { doc = null; }
    if (!doc?.documentElement) return;
    const read = () => {
      setRoom(box.current?.clientWidth || 0);
      // Once the frame is as wide as the letter asked, the letter fits it and
      // reports nothing: the width it asked for stands until the next letter.
      const w = letterWidth(doc);
      if (w) setWide((was) => Math.max(was, w));
      const h = letterHeight(doc);
      if (h) setTall(h);
    };
    read();
    if (typeof ResizeObserver === 'function') {
      watch.current = new ResizeObserver(read);
      watch.current.observe(doc.documentElement);
    }
  };
  return { frame, box, tall, wide, room, onLoad };
}

export default function MessageBody({ html, text, height, bare = false }) {
  const a = useAirmail();
  const dark = useTheme().palette.mode === 'dark';
  const { frame, box, tall, wide, room, onLoad } = useLetterFit(html);
  if (html) {
    // A letter wider than its room is laid out at the width it asked for and
    // drawn smaller from out here (R6). The letter itself is not written to.
    const scale = fitScale(wide, room);
    const shrunk = scale < 1;
    // At the floor the letter is still wider than the room: the box scrolls.
    const spills = shrunk && Math.floor(wide * scale) > room;
    return (
      <Box
        ref={box}
        data-letter-box=""
        data-scale={shrunk ? scale.toFixed(3) : undefined}
        sx={{
          overflowX: spills ? 'auto' : 'hidden',
          overflowY: 'hidden',
          ...(!bare && { border: `1px solid ${a.rule}`, borderRadius: '8px' }),
          // A scaled frame still takes its unscaled room in the page, so the
          // box is told the height that is drawn.
          ...(shrunk && tall && { height: `${Math.ceil(tall * scale) + (spills ? SIDEWAYS_BAR : 0) + (bare ? 0 : 2)}px` }),
        }}
      >
        <Box
          component="iframe"
          ref={frame}
          onLoad={onLoad}
          title="Message"
          sandbox={IFRAME_SANDBOX}
          referrerPolicy="no-referrer"
          srcDoc={html}
          data-fitted={tall ? '' : undefined}
          sx={{
            width: shrunk ? `${wide}px` : '100%',
            ...(shrunk && { transform: `scale(${scale})`, transformOrigin: '0 0' }),
            // The letter's own height once it is known. Until then, the pane's
            // measured height (the stacked reader pane), or a guess from the screen.
            ...(tall ? { height: `${tall}px` } : height ? { height: `${height}px`, minHeight: 200 } : {
              height: 'calc(100vh - 240px)',
              '@supports (height: 100dvh)': { height: 'calc(100dvh - 240px)' },
              minHeight: 360,
            }),
            border: 0,
            bgcolor: '#fff',
            ...(dark && { filter: `brightness(${FRAME_DIM})` }),
            display: 'block',
          }}
        />
      </Box>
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
