// Weight and BloodPressure are the two collections whose owner field is
// `userId`, not `user_id`. Asked for the other spelling they match nothing, so
// no insight ever saw a weight or a blood pressure.
import { describe, test, expect, jest, afterEach } from '@jest/globals';
import Weight from '../../models/Weight.js';
import BloodPressure from '../../models/BloodPressure.js';

const mod = (p) => new URL(p, import.meta.url).pathname;
jest.unstable_mockModule(mod('../../services/aiGeekClient.js'), () => ({ __esModule: true, default: { feature: jest.fn() }, UNAVAILABLE_MESSAGE: 'x' }));
const { default: service } = await import('../../services/aiInsightsService.js');

const from = new Date('2026-12-01');
const to = new Date('2026-12-08');
const rows = (value) => ({ sort: () => ({ lean: async () => value }) });
afterEach(() => jest.restoreAllMocks());

describe.each([
  ['weight', Weight, (...a) => service.getWeightContext(...a), [{ weight_value: 190 }, { weight_value: 188 }]],
  ['blood pressure', BloodPressure, (...a) => service.getBPContext(...a), [{ systolic: 120, diastolic: 70 }, { systolic: 118, diastolic: 70 }]],
])('%s', (_name, Model, read, found) => {
  test('is asked for by the field the collection has', async () => {
    const find = jest.spyOn(Model, 'find').mockReturnValue(rows(found));
    const context = await read('u1', from, to);
    const [filter] = find.mock.calls[0];
    expect(filter).toEqual({ userId: 'u1', log_date: { $gte: from, $lte: to } });
    Object.keys(filter).forEach((key) => expect(Model.schema.path(key)).toBeDefined());
    expect(context.entries).toBe(2);
  });
});
