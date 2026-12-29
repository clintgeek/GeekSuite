// A calendar invite in a letter, read only (DAILY_USE_SPEC D4). Just enough
// iCalendar (RFC 5545) for a card: the first VEVENT's what, when, where and
// who. Nothing is answered, sent or added to a calendar. A sender writes this
// text, so every value is checked and cut, and the parser never throws.

import { isPlainAddress } from './sendConfig.js';

export const ICS_MAX_BYTES = 256 * 1024;
const TEXT_MAX = 300;
const TZ_MAX = 64;
/** How many calendar parts of one letter are tried. */
const PARTS_MAX = 5;

const cut = (text, max) => Array.from(text).slice(0, max).join('').trim();
/** TEXT values: \n, \, \; \\ mean themselves; other control characters go. */
const textOf = (raw) => cut(raw.replace(/\\([nN,;\\])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c)).replace(/[^\P{Cc}\n]/gu, ' '), TEXT_MAX);

/** One unfolded line → { name, params, value }, or null. A quoted parameter may hold : and ; */
function parseLine(line) {
  const parts = [];
  let quoted = false;
  let from = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === ';' || ch === ':')) {
      parts.push(line.slice(from, i));
      from = i + 1;
      if (ch !== ':') continue;
      const params = {};
      for (const p of parts.slice(1)) {
        const eq = p.indexOf('=');
        if (eq > 0) params[`$${p.slice(0, eq).trim().toUpperCase()}`] = p.slice(eq + 1).replace(/"/g, '').trim();
      }
      return { name: parts[0].trim().toUpperCase(), params, value: line.slice(from) };
    }
  }
  return null;
}

/** A DTSTART or DTEND → { kind, at, tz }, or null when it is not a real date. */
function momentOf(prop) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/i.exec(prop?.value.trim() || '');
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const iso = `${y}-${mo}-${d}T${h || '00'}:${mi || '00'}:${s || '00'}`;
  const real = new Date(`${iso}Z`);
  // The 31st of February reads as the 3rd of March: not a date anyone wrote.
  if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 19) !== iso) return null;
  if (!h) return { kind: 'date', at: iso.slice(0, 10), tz: null };
  if (z) return { kind: 'utc', at: `${iso}Z`, tz: null };
  const tz = prop.params.$TZID || '';
  return { kind: 'wall', at: iso, tz: tz.length <= TZ_MAX && /^[A-Za-z0-9 _+\-/.,:()&]+$/.test(tz) ? tz : null };
}

function organizerOf(prop) {
  if (!prop) return null;
  const address = prop.value.trim().replace(/^mailto:/i, '');
  const name = cut((prop.params.$CN || '').replace(/\p{Cc}/gu, ' '), TEXT_MAX);
  const out = { name, address: isPlainAddress(address) ? address : '' };
  return out.name || out.address ? out : null;
}

function read(text) {
  let method = null;
  const event = {};
  const inside = []; // the components we are in, outermost first
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n|\r/)) {
    const prop = parseLine(line);
    if (!prop) continue;
    if (prop.name === 'BEGIN') { inside.push(prop.value.trim().toUpperCase()); continue; }
    const here = inside.at(-1);
    if (prop.name === 'END') {
      if (here === 'VEVENT') break; // the first event only
      inside.pop();
      continue;
    }
    if (here === 'VCALENDAR' && prop.name === 'METHOD') method = prop.value.trim().toUpperCase();
    // An alarm inside the event has a description of its own: only the event's lines count.
    if (here === 'VEVENT' && !Object.hasOwn(event, prop.name)) event[prop.name] = prop;
  }
  const start = momentOf(event.DTSTART);
  if (!start) return null;
  const end = momentOf(event.DTEND);
  // The answer has one `kind` and one `tz`: an end written another way (a
  // flight that lands in another zone) would be read wrongly, so it is left out.
  const endFits = end && end.kind === start.kind && end.tz === start.tz && (event.DTEND.params.$TZID || '') === (event.DTSTART.params.$TZID || '') && end.at > start.at;
  return {
    method: method && /^[A-Z-]{1,32}$/.test(method) ? method : null,
    summary: textOf(event.SUMMARY?.value || ''),
    location: textOf(event.LOCATION?.value || ''),
    organizer: organizerOf(event.ORGANIZER),
    start: start.at,
    end: endFits ? end.at : null,
    kind: start.kind,
    tz: start.tz,
    repeats: Boolean(event.RRULE),
    cancelled: method === 'CANCEL' || event.STATUS?.value.trim().toUpperCase() === 'CANCELLED',
  };
}

/** The first event of a calendar file, or null. Never throws. */
export function parseInvite(text) {
  if (typeof text !== 'string' || text.length > ICS_MAX_BYTES) return null;
  try { return read(text); } catch { return null; }
}

function decode(part) {
  const charset = part.headers?.get?.('content-type')?.params?.charset || 'utf-8';
  try { return new TextDecoder(charset).decode(part.content); } catch { return new TextDecoder().decode(part.content); }
}

/** The invite a parsed letter carries: its text/calendar part first, else an attached .ics. null when there is none. */
export function findInvite(attachments) {
  const parts = (attachments || []).filter((a) => Buffer.isBuffer(a.content) && a.content.length <= ICS_MAX_BYTES);
  const isCalendar = (a) => String(a.contentType || '').toLowerCase() === 'text/calendar';
  const isFile = (a) => /\.ics$/i.test(String(a.filename || '').trim()) || String(a.contentType || '').toLowerCase() === 'application/ics';
  for (const part of [...parts.filter(isCalendar), ...parts.filter((a) => !isCalendar(a) && isFile(a))].slice(0, PARTS_MAX)) {
    const invite = parseInvite(decode(part));
    if (invite) return invite;
  }
  return null;
}
