/**
 * An entry's note, when a person wrote it. The app writes there too: which
 * saved meal a food came from, and what the background check changed.
 */
const AUTOMATIC = /^(?:\(Copied\) )*(?:Added from meal: |Adjusted \d+ → \d+ cal on review)/;

export const personalNote = (notes) => {
  const text = String(notes || '').trim();
  return AUTOMATIC.test(text) ? '' : text;
};
