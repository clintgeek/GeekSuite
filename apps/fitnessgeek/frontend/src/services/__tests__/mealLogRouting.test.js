/**
 * A whole logged meal: the day's read asks which rows belong together, and
 * remove and move go to the gateway's `removeMealLog` / `moveMealLog`.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const query = vi.fn(() => Promise.resolve({ data: { foodLogs: [] } }));
const mutate = vi.fn();

vi.mock('@geeksuite/api-client', () => ({
  createApolloClient: () => ({ query, mutate }),
}));

const { fitnessGeekService } = await import('../fitnessGeekService.js');

const sent = (mock) => {
  const call = mock.mock.calls[0][0];
  const doc = call.query || call.mutation;
  return { name: doc.definitions[0].name.value, text: doc.loc.source.body, variables: call.variables };
};

describe('meal log calls', () => {
  beforeEach(() => { query.mockClear(); mutate.mockReset(); });

  it('the day’s logs carry meal_log_id', async () => {
    await fitnessGeekService.getLogsForDate('2026-10-16');
    expect(sent(query).text).toContain('meal_log_id');
  });

  it('removes one logged meal and hands back its rows, whole enough to restore', async () => {
    mutate.mockResolvedValue({ data: { removeMealLog: [{ id: 'a' }] } });
    await expect(fitnessGeekService.removeMealLog('m1')).resolves.toEqual([{ id: 'a' }]);
    const op = sent(mutate);
    expect(op.name).toBe('RemoveMealLog');
    expect(op.variables).toEqual({ mealLogId: 'm1' });
    for (const field of ['log_date', 'meal_type', 'servings', 'notes', 'estimated', 'meal_log_id', 'created_at', 'sodium_mg', 'food_item_id { id }']) {
      expect(op.text).toContain(field);
    }
  });

  it('moves one logged meal by calendar day and meal', async () => {
    mutate.mockResolvedValue({ data: { moveMealLog: [{ id: 'a' }] } });
    await fitnessGeekService.moveMealLog('m1', { date: '2026-10-15', mealType: 'dinner' });
    const op = sent(mutate);
    expect(op.name).toBe('MoveMealLog');
    expect(op.variables).toEqual({ mealLogId: 'm1', date: '2026-10-15', mealType: 'dinner' });
  });
});
