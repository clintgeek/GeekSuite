// Safe rendering for mail HTML (INBOX_SPEC §4.2 items 1–3, 6).
//
// The output is a whole document meant for
//   <iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcdoc=…>
// (never allow-scripts: INBOX_SPEC §4.2 item 4)
// and is never inserted into the app's own DOM. Defence in depth: this
// sanitizer, then the CSP <meta> it puts first in <head>, then the sandbox.
//
// Nothing remote survives unless the caller rewrites it: every <img src> goes
// through `rewriteImage`, which returns a URL on our own /img/ path (signed,
// short-lived; see imageToken.js) or null for the placeholder.

import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import * as csstree from 'css-tree';

export const PUBLIC_ORIGIN_DEFAULT = 'https://mail.clintgeek.com';

/** 1×1 transparent GIF: what a blocked image becomes. */
export const PLACEHOLDER_IMAGE =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const LINK_SCHEMES = /^(?:https?|mailto|tel):/i;
const RASTER_DATA_URI = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;

// Tags that never survive, on top of what the html profile already drops
// (script, svg, math are outside the profile).
const FORBID_TAGS = [
  'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'fieldset',
  'base', 'meta', 'link', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'portal', 'template', 'noscript', 'video', 'audio', 'source', 'track', 'picture',
  'dialog', 'slot',
];
// Attributes that can fetch, navigate or name another window.
const FORBID_ATTR = [
  'srcset', 'background', 'poster', 'action', 'formaction', 'ping', 'lowsrc', 'dynsrc',
  'longdesc', 'usemap', 'target', 'xmlns', 'download', 'cite',
];

/** The class of the element that stands in for the letter's own <body> (bodyWrap). */
export const BODY_CLASS = 'mg-body';

const CSS_BANNED = /url\s*\(|image-set\s*\(|@import|expression\s*\(|behavior|-moz-binding|\\/i;

/**
 * Our own few rules, ahead of the letter's: keep a letter inside the width of
 * the frame it is shown in, so a phone does not have to scroll it sideways.
 * Plain CSS and nothing else: the frame's sandbox stays as strict as it was,
 * and nothing here fetches. It cannot fix every letter (a table whose cells
 * cannot shrink still scrolls), only the common ones:
 *   - pictures and tables are never wider than the frame;
 *   - a picture made narrower keeps its shape (not a placeholder: that is a
 *     1x1 image holding the place of a hidden one, and has no shape to keep);
 *   - long words, links and preformatted lines wrap.
 */
export const FIT_CSS =
  // A letter that names no font is not set in the browser's Times; one that
  // names its own (in a style block, or on its body: see bodyWrap) wins.
  'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a}' +
  // No minimum height: the page sizes the frame to the letter (MessageBody.jsx),
  // and a floor tied to the frame's own height could never shrink again.
  `.${BODY_CLASS}{box-sizing:border-box;padding:12px}` +
  'html,body{max-width:100%}' +
  'body{overflow-wrap:break-word;word-wrap:break-word}' +
  'img,table{max-width:100%!important}' +
  `img:not([src="${PLACEHOLDER_IMAGE}"]){height:auto!important}` +
  // A hidden picture keeps its place but not the whole of it: a faint, short
  // block, so a letter read without its pictures is not mostly empty space.
  `img[src="${PLACEHOLDER_IMAGE}"]{max-height:72px!important;background:#f0f0ee}` +
  'pre{white-space:pre-wrap;overflow-wrap:anywhere}';

/**
 * Clean CSS text. `kind` is 'stylesheet' (a <style> block) or
 * 'declarationList' (a style="" attribute). Declarations that could fetch or
 * run anything are removed; @import, @font-face and @namespace rules go
 * whole. Returns '' when the CSS can't be parsed: unparseable CSS is dropped,
 * never passed through.
 */
export function cleanCss(text, kind) {
  if (typeof text !== 'string' || !text.trim()) return '';
  // Mail clients wrap <style> bodies in <!-- -->. Those are harmless CDO/CDC
  // tokens; take them out so they don't cost the message all its CSS.
  if (kind === 'stylesheet') text = text.replace(/<!--|-->/g, ' ');
  let ast;
  let parseFailed = false;
  try {
    ast = csstree.parse(text, {
      context: kind,
      parseValue: true,
      onParseError: () => { parseFailed = true; },
    });
  } catch {
    return '';
  }
  if (parseFailed) return '';

  csstree.walk(ast, {
    visit: 'Atrule',
    enter(node, item, list) {
      const name = String(node.name || '').toLowerCase();
      if (list && ['import', 'font-face', 'namespace', 'document', '-moz-document'].includes(name)) {
        list.remove(item);
      }
    },
  });
  csstree.walk(ast, {
    visit: 'Declaration',
    enter(node, item, list) {
      if (!list) return;
      const decl = csstree.generate(node);
      if (CSS_BANNED.test(decl)) list.remove(item);
    },
  });
  // Anything that slipped past the structured pass (escapes, odd nodes).
  const out = csstree.generate(ast);
  if (CSS_BANNED.test(out)) return '';
  // css-tree decodes escapes, so "\3c/style\3e" comes out as a literal
  // </style>. Valid CSS never needs a raw <; refuse it rather than lean on
  // DOMPurify's own markup probe running after this hook (Gemmy #3457).
  if (out.includes('<')) return '';
  return out;
}

const COLOR_ATTR = /^#?[0-9a-z]{3,20}$/i;
const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The opening tag of the element that stands in for the letter's <body>.
 *
 * The cleaned letter is a fragment: its <body> tag is gone, and with it the
 * ground and the type the sender set there. A letter with white words on a
 * dark body would then be white on white. So what the body said about its own
 * look is carried onto a wrapper: `style` (cleaned like every other style),
 * `bgcolor` and `text` (a plain colour name or hex, nothing else). No other
 * attribute is carried, and the tag is built here from checked values, never
 * copied.
 * @param {string} html  the letter as it arrived
 * @param {Document} doc  an inert document to parse it in
 */
export function bodyWrap(html, doc) {
  let css = '';
  try {
    const body = new doc.defaultView.DOMParser().parseFromString(String(html || ''), 'text/html').body;
    const bg = body?.getAttribute('bgcolor');
    const ink = body?.getAttribute('text');
    if (bg && COLOR_ATTR.test(bg.trim())) css += `background-color:${bg.trim()};`;
    if (ink && COLOR_ATTR.test(ink.trim())) css += `color:${ink.trim()};`;
    css += cleanCss(body?.getAttribute('style') || '', 'declarationList');
    // What was put together must itself pass: a colour that is no colour drops the lot.
    css = cleanCss(css, 'declarationList');
  } catch {
    css = '';
  }
  return `<div class="${BODY_CLASS}"${css ? ` style="${escAttr(css)}"` : ''}>`;
}

let purifier = null;
let purifierDoc = null;
function getPurifier() {
  if (!purifier) {
    const { window } = new JSDOM('');
    purifier = createDOMPurify(window);
    purifierDoc = window.document;
  }
  return purifier;
}

/**
 * Sanitize one message's HTML into a srcdoc-ready document.
 *
 * @param {string} html  the message's HTML part, as decoded by mailparser
 * @param {object} [opts]
 * @param {(url: string, kind: 'remote'|'cid') => string|null} [opts.rewriteImage]
 *        returns a same-origin /img/ URL to load the image, or null to block it
 * @param {string} [opts.publicOrigin]  origin allowed in img-src (default mail.clintgeek.com)
 * @returns {{ html: string, blockedImages: number, remoteImages: number, inlineImages: number }}
 */
export function sanitizeMailHtml(html, opts = {}) {
  const rewriteImage = typeof opts.rewriteImage === 'function' ? opts.rewriteImage : () => null;
  const origin = String(opts.publicOrigin || PUBLIC_ORIGIN_DEFAULT).replace(/\/+$/, '');
  const imgPrefix = `${origin}/img/`;
  const DOMPurify = getPurifier();
  let blockedImages = 0;
  let remoteImages = 0;
  // cid: images that load: pictures carried in the message itself.
  let inlineImages = 0;

  const imageFor = (raw) => {
    const value = String(raw || '').trim();
    if (RASTER_DATA_URI.test(value)) return value;
    let kind = null;
    if (/^cid:/i.test(value)) kind = 'cid';
    else if (/^https?:\/\//i.test(value)) kind = 'remote';
    if (kind === 'remote') remoteImages += 1;
    if (kind) {
      const rewritten = rewriteImage(value, kind);
      // Only our own /img/ path may come back; anything else is a caller bug.
      if (typeof rewritten === 'string' && rewritten.startsWith(imgPrefix)) {
        if (kind === 'cid') inlineImages += 1;
        return rewritten;
      }
    }
    blockedImages += 1;
    return PLACEHOLDER_IMAGE;
  };

  DOMPurify.removeAllHooks();
  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    const name = data.attrName;
    if (name === 'style') {
      const css = cleanCss(data.attrValue, 'declarationList');
      if (css) data.attrValue = css;
      else data.keepAttr = false;
      return;
    }
    if (name === 'src' && node.nodeName === 'IMG') {
      // forceKeepAttr skips DOMPurify's own write-back, so set it here.
      const value = imageFor(data.attrValue);
      node.setAttribute('src', value);
      data.attrValue = value;
      data.forceKeepAttr = true;
      return;
    }
    if (name === 'src') {
      data.keepAttr = false;
      return;
    }
    if (name === 'href' && node.nodeName !== 'A' && node.nodeName !== 'AREA') {
      data.keepAttr = false;
    }
  });
  DOMPurify.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'style') {
      const css = cleanCss(node.textContent || '', 'stylesheet');
      node.textContent = css;
    }
  });
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName === 'A' || node.nodeName === 'AREA') {
      const href = node.getAttribute('href');
      if (href !== null && !LINK_SCHEMES.test(href.trim())) node.removeAttribute('href');
      if (node.hasAttribute('href')) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
    if (node.nodeName === 'IMG' && !node.hasAttribute('src')) {
      blockedImages += 1;
      node.setAttribute('src', PLACEHOLDER_IMAGE);
    }
  });

  let body;
  try {
    body = DOMPurify.sanitize(String(html || ''), {
      USE_PROFILES: { html: true },
      FORBID_TAGS,
      FORBID_ATTR,
      ADD_TAGS: ['style'],
      ALLOWED_URI_REGEXP: LINK_SCHEMES,
      ALLOW_DATA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      FORCE_BODY: true,
      WHOLE_DOCUMENT: false,
      SANITIZE_NAMED_PROPS: true,
    });
  } finally {
    DOMPurify.removeAllHooks();
  }

  const csp = `default-src 'none'; img-src data: ${imgPrefix}; style-src 'unsafe-inline'`;
  const doc =
    '<!doctype html><html><head>' +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta charset="utf-8"><meta name="referrer" content="no-referrer">' +
    `<style>${FIT_CSS}</style>` +
    '</head><body>' + bodyWrap(html, purifierDoc) + body + '</div></body></html>';
  return { html: doc, blockedImages, remoteImages, inlineImages };
}
