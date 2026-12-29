import { describe, it, expect } from 'vitest';
import { weightsCsv } from '../exportCsv.js';

describe('weightsCsv', () => {
  it('is every weigh-in on its own calendar day, oldest first, with its source', () => {
    const csv = weightsCsv([
      { id: '2', weight_value: 217.4, log_date: '2026-10-16T00:00:00.000Z', source: 'garmin', notes: null },
      { id: '1', weight_value: 218, log_date: '2026-10-15T00:00:00.000Z', source: 'manual', notes: 'after a run, dry' },
    ]);
    expect(csv.replace(/^\uFEFF/, '').trim().split('\r\n')).toEqual([
      'Date,Weight (lb),Source,Note',
      '2026-10-15,218,manual,"after a run, dry"',
      '2026-10-16,217.4,garmin,',
    ]);
  });
});
