/**
 * notegeekClientId.test.js — createNote idempotency (DOCS/OFFLINE_PLAN.md
 * §3.4, contract C1; the same rule as createTask's clientId in
 * todogeekIntegrity2026_11.test.js).
 */
import { jest, describe, test, expect, beforeAll, afterEach, afterAll } from '@jest/globals';
import mongoose from 'mongoose';

const { default: Note } = await import('../graphql/notegeek/models/Note.js');
const { resolvers } = await import('../graphql/notegeek/resolvers.js');
const { createNoteArgsSchema } = await import('../graphql/notegeek/validation.js');

const { Mutation } = resolvers;
const ALICE = new mongoose.Types.ObjectId();
const BOB = new mongoose.Types.ObjectId();
const ctx = (userId) => ({ user: { id: String(userId) } });
const create = (args, who = ALICE) =>
  Mutation.createNote(null, { content: 'body', type: 'markdown', ...args }, ctx(who));

beforeAll(async () => {
  await Note.db.asPromise();
  // The unique partial index must exist before the race tests mean anything.
  await Note.syncIndexes();
}, 60000);

afterEach(async () => {
  jest.restoreAllMocks();
  await Note.deleteMany({});
});

afterAll(async () => {
  await Note.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

describe('createNote clientId', () => {
  test('a create with a clientId stores it and returns the note', async () => {
    const n = await create({ title: 'T', clientId: 'ng:aaa' });
    expect(n.title).toBe('T');
    expect(n.clientId).toBe('ng:aaa');
  });

  test('a retry returns the same note, leaves one document, and does not modify it', async () => {
    const a = await create({ title: 'first', content: 'first body', clientId: 'ng:retry' });
    const b = await create({ title: 'second', content: 'DIFFERENT', clientId: 'ng:retry' });
    expect(String(b._id)).toBe(String(a._id));
    expect(b.title).toBe('first');
    expect(b.content).toBe('first body');
    expect(await Note.countDocuments({ userId: ALICE })).toBe(1);
  });

  test('concurrent retries still make one note', async () => {
    const rows = await Promise.all([1, 2, 3].map(() => create({ clientId: 'ng:race' })));
    expect(new Set(rows.map((r) => String(r._id))).size).toBe(1);
    expect(await Note.countDocuments({ userId: ALICE })).toBe(1);
  });

  test('the duplicate-key path: a lookup that misses, then a save that collides, returns the existing note', async () => {
    const first = await create({ clientId: 'ng:dup' });
    const spy = jest.spyOn(Note, 'findOne').mockImplementationOnce(() => Promise.resolve(null));
    const again = await create({ clientId: 'ng:dup' });
    expect(spy).toHaveBeenCalled();
    expect(String(again._id)).toBe(String(first._id));
    expect(await Note.countDocuments({ userId: ALICE })).toBe(1);
  });

  test('another user with the same clientId gets their own note', async () => {
    const a = await create({ title: 'mine', clientId: 'ng:shared' });
    const b = await create({ title: 'theirs', clientId: 'ng:shared' }, BOB);
    expect(String(b._id)).not.toBe(String(a._id));
    expect(String(b.userId)).toBe(String(BOB));
    expect(b.title).toBe('theirs');
    expect(await Note.countDocuments({})).toBe(2);
  });

  test('creates without a clientId are never deduplicated', async () => {
    await create({ title: 'twice' });
    await create({ title: 'twice' });
    expect(await Note.countDocuments({ userId: ALICE })).toBe(2);
    const raw = await Note.collection.findOne({ userId: ALICE });
    expect('clientId' in raw).toBe(false);
  });

  test('an archived or deleted note with that clientId is still returned, not duplicated', async () => {
    const a = await create({ clientId: 'ng:gone' });
    await Note.updateOne({ _id: a._id }, { $set: { archived: true, deletedAt: new Date() } });
    const b = await create({ clientId: 'ng:gone' });
    expect(String(b._id)).toBe(String(a._id));
    expect(await Note.countDocuments({ userId: ALICE })).toBe(1);
  });

  test('validation: blank and over-long clientIds are rejected, null is allowed', () => {
    const ok = (clientId) => createNoteArgsSchema.safeParse({ content: 'x', clientId }).success;
    expect(ok('ng:ok')).toBe(true);
    expect(ok(null)).toBe(true);
    expect(ok('   ')).toBe(false);
    expect(ok('x'.repeat(101))).toBe(false);
  });
});
