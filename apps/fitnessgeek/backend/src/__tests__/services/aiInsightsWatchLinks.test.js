/**
 * A person with no watch has no sleep, stress or body battery to link to
 * anything, so the patterns prompt must not ask for those links. With a watch
 * it says how little of the 30 days the watch data covers.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals';

const mod = (p) => new URL(p, import.meta.url).pathname;
const feature = jest.fn();
jest.unstable_mockModule(mod('../../services/aiGeekClient.js'), () => ({ __esModule: true, default: { feature }, UNAVAILABLE_MESSAGE: 'x' }));
const { default: service } = await import('../../services/aiInsightsService.js');

const promptFor = async (garmin) => {
  jest.spyOn(service, 'buildUserContext').mockResolvedValue({ nutrition: { entries: 3 }, garmin });
  await service.analyzeCorrelations('u1');
  return feature.mock.calls[0][1].user;
};
beforeEach(() => {
  feature.mockReset().mockResolvedValue({ ok: true, data: 'text', provenance: {} });
});

describe('the patterns prompt', () => {
  test('no watch: food and weight only', async () => {
    const prompt = await promptFor(null);
    expect(prompt).not.toMatch(/sleep|stress|body battery/i);
    expect(prompt).toContain('- Macro adherence and weight trends');
  });

  test('with a watch: asks for the links, and says the data is 7 nights', async () => {
    const prompt = await promptFor({ entries: 7 });
    expect(prompt).toContain('Late eating and sleep scores');
    expect(prompt).toContain('only the last 7 nights');
  });
});
