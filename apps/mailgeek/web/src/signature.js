// The signature in a letter's text (DAILY_USE_SPEC D5). No React in here.
//
// It is plain text in the body, under the usual "-- " line, put there when the
// compose opens: the person sees it, can change it for this one letter, or
// take it out. Nothing is added when the letter is sent.

export const SIGNATURE_MAX = 2000;

/** The lines a signature adds to a letter: the "-- " line, then the signature. '' when there is none. */
export const signatureBlock = (sig) => {
  const text = String(sig || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  return text ? `-- \n${text}` : '';
};

/**
 * A letter's starting text with the signature in it: at the foot of a new
 * letter, and above the quoted original of a reply or forward (which starts
 * with two empty lines to write in).
 */
export function withSignature(text, sig) {
  const block = signatureBlock(sig);
  const body = text || '';
  if (!block) return body;
  if (!body) return `\n\n${block}`;
  if (body.startsWith('\n\n')) return `\n\n${block}\n${body.slice(1)}`;
  return `${body}\n\n${block}`;
}

/**
 * The text after the sending identity (or its signature) changed. The old
 * signature is swapped for the new one where it still stands as it was put
 * in; one the person has edited is theirs now and is left alone.
 */
export function swapSignature(text, oldSig, newSig) {
  const was = signatureBlock(oldSig);
  const now = signatureBlock(newSig);
  const body = text || '';
  if (was === now) return body;
  if (!was) return withSignature(body, newSig);
  // Whole lines only: "Sam" is not found inside "Sam (on holiday)".
  let at = body.indexOf(was);
  while (at >= 0 && !((at === 0 || body[at - 1] === '\n') && (at + was.length === body.length || body[at + was.length] === '\n'))) at = body.indexOf(was, at + 1);
  if (at < 0) return body;
  if (now) return body.slice(0, at) + now + body.slice(at + was.length);
  return body.slice(0, at).replace(/\n\n$/, '') + body.slice(at + was.length);
}
