/**
 * Every way of logging food can carry the id the gateway de-duplicates on,
 * and an answer that is not FitnessGeek's (a shop's Wi-Fi sign-in page) is
 * "no signal", never "nothing logged".
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { query, mutate } = vi.hoisted(() => ({ query: vi.fn(), mutate: vi.fn() }));
vi.mock('@geeksuite/api-client', () => ({ createApolloClient: () => ({ query, mutate }) }));

const { fitnessGeekService } = await import('../fitnessGeekService.js');
const { foodService } = await import('../foodService.js');
const { restClient } = await import('../restClient.js');
const { isUnreachable, reach } = await import('../../offline/unreachable.js');
const { errorMessage, OFFLINE_MESSAGE } = await import('../../utils/errorMessage.js');

const PORTAL = '<!DOCTYPE html><html><head><title>Shop Wi-Fi</title></head><body>Accept the terms</body></html>';
const answerRest = (data, status = 200) => {
  restClient.defaults.adapter = async (config) => ({ data, status, statusText: '', headers: {}, config });
};
const sent = () => mutate.mock.calls[0][0];
const doc = (call) => call.mutation.loc.source.body;

beforeEach(() => { query.mockReset(); mutate.mockReset(); reach.report(true); });

describe('the client id goes with the write', () => {
  it('one food', async () => {
    mutate.mockResolvedValue({ data: { addFoodLog: { id: 'l1' } } });
    await fitnessGeekService.addFoodToLog({ food_item: { id: 'x', name: 'Egg' }, meal_type: 'lunch', servings: 2, log_date: '2026-10-14' }, { clientId: 'c-1', timeoutMs: 8000 });
    expect(doc(sent())).toMatch(/addFoodLog\(input: \$input, clientId: \$clientId\)/);
    expect(sent().variables.clientId).toBe('c-1');
    expect(sent().variables.input).not.toHaveProperty('clientId');
    expect(sent().context.timeoutMs).toBe(8000);
  });

  it('a saved meal, whole and in part', async () => {
    mutate.mockResolvedValue({ data: { logMeal: [{ id: 'l1' }] } });
    await fitnessGeekService.addMealToLog('m1', '2026-10-14', 'lunch', 1, { clientId: 'c-2' });
    await fitnessGeekService.addMealToLog('m1', '2026-10-14', 'lunch', 0.5, { clientId: 'c-3' });
    expect(mutate.mock.calls.map(([c]) => c.variables.clientId)).toEqual(['c-2', 'c-3']);
    for (const [call] of mutate.mock.calls) expect(doc(call)).toContain('clientId: $clientId');
  });

  it('a household meal', async () => {
    mutate.mockResolvedValue({ data: { copyFitnessMeal: [{ id: 'l1' }] } });
    await fitnessGeekService.copyMeal('2026-10-14', '2026-10-14', 'dinner', 'dinner', 'u2', { clientId: 'c-4' });
    expect(sent().variables.clientId).toBe('c-4');
    expect(doc(sent())).toContain('clientId: $clientId');
  });
});

describe('a Wi-Fi sign-in page is not an answer', () => {
  it('to a described meal', async () => {
    answerRest(PORTAL);
    const err = await foodService.describe('soup', { date: '2026-10-14' }).catch((e) => e);
    expect(isUnreachable(err)).toBe(true);
    expect(errorMessage(err)).toBe(OFFLINE_MESSAGE);
    expect(reach.get()).toBe(false);
  });

  it('to a described meal, dressed as an empty answer', async () => {
    answerRest({});
    const err = await foodService.describe('soup', { date: '2026-10-14' }).catch((e) => e);
    expect(isUnreachable(err)).toBe(true);
  });

  it('to a search or a barcode: never "not found"', async () => {
    answerRest(PORTAL);
    expect(isUnreachable(await foodService.suggest('egg').catch((e) => e))).toBe(true);
    expect(isUnreachable(await fitnessGeekService.getFoodByBarcode('12345678').catch((e) => e))).toBe(true);
  });

  it('to a GraphQL write', async () => {
    mutate.mockRejectedValue({ networkError: Object.assign(new Error('Unexpected token <'), { name: 'ServerParseError', statusCode: 200, bodyText: PORTAL }) });
    const err = await fitnessGeekService.deleteFoodLog('a').catch((e) => e);
    expect(errorMessage(err)).toBe(OFFLINE_MESSAGE);
    expect(reach.get()).toBe(false);
  });

  it('while an ordinary answer is', async () => {
    answerRest({ success: true, data: { logged: [], skipped: [] } });
    await expect(foodService.describe('soup', { date: '2026-10-14' })).resolves.toMatchObject({ logged: [] });
    expect(reach.get()).toBe(true);
  });
});
