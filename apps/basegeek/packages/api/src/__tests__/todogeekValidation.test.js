/**
 * todogeekValidation.test.js
 *
 * Covers the zod input-validation gate in front of todogeek's mutations
 * (SUITE_TODO's "input validation (Joi/Zod)" item, flagged there for
 * todogeek's "client-controllable timestamps, unbounded strings"):
 *   1. Every validated mutation family (createTask, updateTask) accepts its normal input and rejects
 *      at least two kinds of bad input.
 *   2. Every rejection carries the same shape: a GraphQLError with
 *      `extensions.code = 'BAD_USER_INPUT'` and a `details` array.
 *   3. `dueDate`-shaped instant fields are NOT collapsed to midnight — a
 *      task's due time can carry a real reminder hour (reminderService).
 *
 * This is a pure unit suite: no Mongo, no resolvers — just the schemas.
 */

import { GraphQLError } from 'graphql';
import {
  validateInput,
  createTaskSchema,
  updateTaskArgsSchema,
} from '../graphql/todogeek/validation.js';

/** Assert a call throws the shared todogeek validation error shape. */
function expectBadInput(fn) {
  let caught;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(GraphQLError);
  expect(caught.extensions.code).toBe('BAD_USER_INPUT');
  expect(Array.isArray(caught.extensions.details)).toBe(true);
  expect(caught.extensions.details.length).toBeGreaterThan(0);
  return caught;
}

describe('validateInput — shared error shape', () => {
  test('a rejection is a GraphQLError with extensions.code and details', () => {
    const validate = validateInput(createTaskSchema);
    const err = expectBadInput(() => validate({ content: '' }));
    expect(err.extensions.details[0]).toHaveProperty('path');
    expect(err.extensions.details[0]).toHaveProperty('message');
  });

  test('valid input passes through unchanged (no injected keys)', () => {
    const validate = validateInput(updateTaskArgsSchema);
    const out = validate({ id: 'abc', input: { content: 'c' } });
    expect(out).toEqual({ id: 'abc', input: { content: 'c' } });
  });
});

describe('createTask', () => {
  const validate = validateInput(createTaskSchema);

  test('accepts a normal create', () => {
    const out = validate({
      content: 'water plants',
      signifier: '@',
      priority: 2,
      tags: ['home', 'garden'],
      dueDate: '2026-03-15T09:00:00.000Z',
      recurrencePattern: 'weekly',
    });
    expect(out.content).toBe('water plants');
    expect(out.tags).toEqual(['home', 'garden']);
    // An instant dueDate keeps its time-of-day — it is not a calendar field.
    expect(out.dueDate.toISOString()).toBe('2026-03-15T09:00:00.000Z');
  });

  test('rejects empty content', () => {
    expectBadInput(() => validate({ content: '   ' }));
  });

  test('rejects a signifier outside the model enum', () => {
    expectBadInput(() => validate({ content: 'x', signifier: '§' }));
  });

  test('rejects an unknown field', () => {
    expectBadInput(() => validate({ content: 'x', bogus: true }));
  });

  test('rejects a dueDate before the year 2000', () => {
    expectBadInput(() => validate({ content: 'x', dueDate: '1999-12-31' }));
  });

  test('rejects a dueDate more than 10 years out', () => {
    const farFuture = new Date();
    farFuture.setUTCFullYear(farFuture.getUTCFullYear() + 11);
    expectBadInput(() => validate({ content: 'x', dueDate: farFuture }));
  });
});

describe('updateTask', () => {
  const validate = validateInput(updateTaskArgsSchema);

  test('accepts a partial update, including an empty input object', () => {
    expect(validate({ id: 'abc', input: {} })).toEqual({ id: 'abc', input: {} });
    const out = validate({ id: 'abc', input: { priority: 3 }, editScope: 'ALL_INSTANCES' });
    expect(out.editScope).toBe('ALL_INSTANCES');
  });

  test('rejects an unknown key inside input', () => {
    expectBadInput(() => validate({ id: 'abc', input: { taskType: 'task' } }));
  });

  test('rejects an out-of-range priority', () => {
    expectBadInput(() => validate({ id: 'abc', input: { priority: 7 } }));
  });

  test('does not force a dueDate carrying a time-of-day to midnight', () => {
    const out = validate({ id: 'abc', input: { dueDate: new Date('2026-03-15T14:29:00.000Z') } });
    expect(out.input.dueDate.toISOString()).toBe('2026-03-15T14:29:00.000Z');
  });
});
