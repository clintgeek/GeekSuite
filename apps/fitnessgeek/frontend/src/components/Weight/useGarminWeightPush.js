import { useCallback, useRef } from 'react';
import { localDateString } from '@geeksuite/utils';
import { fitnessGeekService } from '../../services/fitnessGeekService';
import { settingsService } from '../../services/settingsService.js';
import logger from '../../utils/logger.js';

/**
 * The instant to stamp a weigh-in with for Garmin. The gateway does
 * `new Date(date)`, so a bare `YYYY-MM-DD` is UTC midnight, which west of UTC
 * is the evening BEFORE. Today is "now"; another day is its local noon.
 */
export function garminWeighInInstant(ymd, now = new Date()) {
  if (ymd === localDateString(now)) return now.toISOString();
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
}

/**
 * Send a hand-typed weigh-in (lb) to Garmin, only for someone with Garmin
 * connected (`garmin.enabled`, the rule the old REST weight controller used).
 * Fail-soft: the weight is already saved, so a failure is one quiet note.
 * The settings are read once per visit, at the first weigh-in.
 */
export function useGarminWeightPush(notify) {
  const connected = useRef(null);

  return useCallback(async (ymd, weightLbs) => {
    const weight = Math.round(Number(weightLbs) * 10) / 10;
    const date = garminWeighInInstant(ymd);
    try {
      if (connected.current === null) {
        const response = await settingsService.getSettings();
        connected.current = Boolean(response?.data?.garmin?.enabled);
      }
    } catch (error) {
      // Unknown is not "connected": send nothing, and ask again next time.
      logger.warn('Could not check for Garmin before sending a weigh-in', error);
      return;
    }
    if (!connected.current) return;

    try {
      await fitnessGeekService.pushWeightToGarmin({
        date,
        weightLbs: weight,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    } catch {
      notify('Saved here, but it didn’t reach Garmin.', { tone: 'info' });
    }
  }, [notify]);
}
