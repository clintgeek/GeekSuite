import { fitnessGeekService } from '../../services/fitnessGeekService.js';
import { reviewOf } from '../FoodLog/estimateWords.js';

/**
 * Hearing about a number that changed after it was shown.
 *
 * The server answers a describe at once and then has a second model check any
 * guess, which can take up to 45 seconds and may rewrite the entry. Nothing
 * told the open page. So each guessed entry is read again twice: once when the
 * check has usually finished, and once when it must have. No polling beyond
 * that, and the second read is skipped when the first found the change.
 *
 * It lives outside React because the sheet that logged the food closes, and
 * the full-page search hands over to Today, well before the check is done.
 */
export const CHECK_AT_MS = [12000, 50000];

const listeners = new Set();

/**
 * @param {{refresh?: Function, apply?: (review) => boolean, announce?: (review) => void}} listener
 *   `refresh` reloads what the page shows; `apply` puts the change on a row
 *   that is on screen and says whether it did; `announce` says it some other
 *   way, and is only asked (once) when no `apply` had the row.
 * @returns {Function} unsubscribe
 */
export function onEstimateReviewed(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function publishReview(review) {
  const all = [...listeners];
  all.forEach((l) => l.refresh?.(review));
  const shown = all.map((l) => Boolean(l.apply?.(review))).some(Boolean);
  if (!shown) all.find((l) => l.announce)?.announce(review);
}

/** An entry changed from somewhere that doesn't hold the page's reload. */
export const refreshDay = () => [...listeners].forEach((l) => l.refresh?.());

async function checkOnce(row) {
  const log = await fitnessGeekService.getFoodLogEntry(row.logId);
  const review = reviewOf(log);
  if (!review) return false;
  publishReview({ logId: row.logId, name: row.name, ...review });
  return true;
}

/** Re-read these just-logged rows (a describe's `logged`) if they were guesses. */
export function watchEstimates(rows = []) {
  rows
    // The server checks a fresh guess, and a reused one nobody has accepted.
    .filter((row) => row?.logId && (row.source === 'estimate' || row.beingChecked))
    .forEach((row) => {
      const [first, last] = CHECK_AT_MS;
      setTimeout(async () => {
        if (await checkOnce(row).catch(() => false)) return;
        setTimeout(() => { checkOnce(row).catch(() => {}); }, last - first);
      }, first);
    });
}
