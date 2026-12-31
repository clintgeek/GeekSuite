import { describe, it, expect, beforeEach } from 'vitest';
import { isUnreachable, isPageInsteadOfData, notOurAnswer, reach, reportOutcome } from '../unreachable.js';

const portal = '<!DOCTYPE html><html><body>Sign in to Shop Wi-Fi</body></html>';

describe('did that reach FitnessGeek?', () => {
  it.each([
    ['a request with no answer', { networkError: new TypeError('Failed to fetch') }],
    ['Safari’s words for it', new TypeError('Load failed')],
    ['axios with no answer', { isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' }],
    ['a timeout', Object.assign(new Error('x'), { name: 'TimeoutError' })],
    ['a restarting server', { networkError: { statusCode: 502 } }],
    ['the session service away', { networkError: { statusCode: 503 } }],
    ['REST behind a restarting proxy', { response: { status: 504, data: '' } }],
    ['a Wi-Fi sign-in page answering a GraphQL call with 200', { networkError: { name: 'ServerParseError', statusCode: 200, bodyText: portal } }],
    ['a Wi-Fi sign-in page answering a REST call with a refusal', { response: { status: 403, data: portal } }],
    ['a network asking for a sign-in', { response: { status: 511, data: '' } }],
    ['an answer that was not ours', notOurAnswer()],
  ])('no: %s', (_what, err) => {
    expect(isUnreachable(err)).toBe(true);
  });

  it.each([
    ['a GraphQL refusal', { graphQLErrors: [{ message: 'Food not found' }] }],
    ['a validation error', { response: { status: 422, data: { error: { message: 'no' } } } }],
    ['an ended session', { networkError: { statusCode: 401 } }],
    ['a server fault', { response: { status: 500, data: { error: {} } } }],
    ['a fault of our own', new Error('Failed to log item')],
    ['Cancel', Object.assign(new Error('canceled'), { name: 'CanceledError' })],
    ['nothing wrong', null],
  ])('yes, or it says nothing: %s', (_what, err) => {
    expect(isUnreachable(err)).toBe(false);
  });

  it('a page where data was asked for is spotted; data is not', () => {
    expect(isPageInsteadOfData({ data: portal })).toBe(true);
    expect(isPageInsteadOfData({ data: { success: true } })).toBe(false);
    expect(isPageInsteadOfData({ data: '' })).toBe(false);
  });
});

describe('the signal', () => {
  beforeEach(() => reach.report(true));
  it('goes down on no answer, stays up on a refusal, and Cancel says nothing', () => {
    reportOutcome({ graphQLErrors: [{ message: 'no' }] });
    expect(reach.get()).toBe(true);
    reportOutcome(new TypeError('Failed to fetch'));
    expect(reach.get()).toBe(false);
    reportOutcome(Object.assign(new Error('canceled'), { name: 'CanceledError' }));
    expect(reach.get()).toBe(false);
    reportOutcome();
    expect(reach.get()).toBe(true);
  });
});
