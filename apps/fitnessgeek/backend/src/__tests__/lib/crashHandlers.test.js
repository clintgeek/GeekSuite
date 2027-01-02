// A crash must leave a structured line behind and a non-zero exit, so the
// container's restart policy brings the app back.
import { describe, test, expect, jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { installCrashHandlers } from '../../lib/crashHandlers.js';

describe('installCrashHandlers', () => {
  test.each(['unhandledRejection', 'uncaughtException'])('%s is logged, then the process exits 1', (event) => {
    const proc = Object.assign(new EventEmitter(), { exit: jest.fn() });
    const logger = { fatal: jest.fn() };
    installCrashHandlers(logger, proc);
    const err = new Error('boom');
    proc.emit(event, err);
    expect(logger.fatal).toHaveBeenCalledWith({ err, event }, expect.any(String));
    expect(proc.exit).toHaveBeenCalledWith(1);
  });

  test('a rejection with no Error is still described, and a failing logger cannot stop the exit', () => {
    const proc = Object.assign(new EventEmitter(), { exit: jest.fn() });
    const logger = { fatal: jest.fn(() => { throw new Error('log pipe closed'); }) };
    installCrashHandlers(logger, proc);
    expect(() => proc.emit('unhandledRejection', undefined)).toThrow('log pipe closed');
    expect(logger.fatal.mock.calls[0][0].err).toBeInstanceOf(Error);
    expect(proc.exit).toHaveBeenCalledWith(1);
  });
});
