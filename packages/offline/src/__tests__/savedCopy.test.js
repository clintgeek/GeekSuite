/**
 * savedCopy.test.js — what an app keeps on the device (OFFLINE_PLAN §3.1).
 *
 * Run with: pnpm --filter @geeksuite/offline test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';

import { createSavedCopy, forgetSavedCopy, requestPersistence, DB_PREFIX } from '../savedCopy.js';

const TASKS = [{ id: 't1', content: 'Call the vet', tags: ['home'], dueDate: '2026-12-01T00:00:00.000Z' }];

describe('createSavedCopy', () => {
  test('what was put comes back after a "reload" (a new handle on the same device)', async () => {
    const factory = new IDBFactory();
    const before = createSavedCopy({ app: 'todogeek', userId: 'chef', factory, now: () => 1000 });
    assert.equal(await before.put('allTasks', TASKS), true, 'it reached the device');
    await before.close();

    const after = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    assert.deepEqual(await after.get('allTasks'), { value: TASKS, savedAt: 1000 });
    await after.close();
  });

  test('nothing saved yet answers null', async () => {
    const copy = createSavedCopy({ app: 'todogeek', userId: 'chef', factory: new IDBFactory() });
    assert.equal(await copy.get('allTasks'), null);
    await copy.close();
  });

  test('a later put replaces the copy and its time', async () => {
    let clock = 1000;
    const copy = createSavedCopy({ app: 'todogeek', userId: 'chef', factory: new IDBFactory(), now: () => clock });
    await copy.put('allTasks', TASKS);
    clock = 2000;
    await copy.put('allTasks', []);
    assert.deepEqual(await copy.get('allTasks'), { value: [], savedAt: 2000 });
    await copy.close();
  });

  test('a different user on the same device never sees the first one\'s copy', async () => {
    const factory = new IDBFactory();
    const chef = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    await chef.put('allTasks', TASKS);
    await chef.close();

    const heather = createSavedCopy({ app: 'todogeek', userId: 'heather', factory });
    assert.equal(await heather.get('allTasks'), null);
    assert.deepEqual(await heather.keys(), []);
    await heather.close();

    // And it is gone for good, not hidden: Chef signing back in starts empty.
    const chefAgain = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    assert.equal(await chefAgain.get('allTasks'), null);
    await chefAgain.close();
  });

  test('the same user coming back (an expired session) keeps the copy', async () => {
    const factory = new IDBFactory();
    const first = createSavedCopy({ app: 'todogeek', userId: 'chef', factory, now: () => 5 });
    await first.put('allTasks', TASKS);
    await first.close();
    const second = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    assert.deepEqual((await second.get('allTasks'))?.value, TASKS);
    await second.close();
  });

  test('apps do not share a database', async () => {
    const factory = new IDBFactory();
    const todo = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    await todo.put('allTasks', TASKS);
    const day = createSavedCopy({ app: 'geekday', userId: 'chef', factory });
    assert.equal(await day.get('allTasks'), null);
    await todo.close();
    await day.close();
  });

  test('keys can be listed by prefix; remove and clear work', async () => {
    const copy = createSavedCopy({ app: 'geekday', userId: 'chef', factory: new IDBFactory() });
    await copy.put('day:2026-11-30', 1);
    await copy.put('day:2026-12-01', 2);
    await copy.put('week:2026-11-30', 3);
    assert.deepEqual((await copy.keys('day:')).sort(), ['day:2026-11-30', 'day:2026-12-01']);
    await copy.remove('day:2026-11-30');
    assert.equal(await copy.get('day:2026-11-30'), null);
    await copy.clear();
    assert.deepEqual(await copy.keys(), []);
    await copy.close();
  });

  test('no user id: nothing is written to the device', async () => {
    const factory = new IDBFactory();
    const copy = createSavedCopy({ app: 'todogeek', userId: '', factory });
    assert.equal(await copy.put('allTasks', TASKS), false);
    assert.deepEqual(await factory.databases(), []);
  });

  test('no IndexedDB (private mode): lasts for the page, never throws', async () => {
    const copy = createSavedCopy({ app: 'todogeek', userId: 'chef', factory: null, now: () => 7 });
    assert.equal(await copy.put('allTasks', TASKS), false, 'not on the device');
    assert.deepEqual(await copy.get('allTasks'), { value: TASKS, savedAt: 7 });
    assert.deepEqual(await copy.keys(), ['allTasks']);
    await copy.remove('allTasks');
    assert.equal(await copy.get('allTasks'), null);
  });

  test('an IndexedDB that throws on open is treated as absent', async () => {
    const factory = { open() { throw new Error('SecurityError'); } };
    const copy = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    assert.equal(await copy.put('allTasks', TASKS), false);
    assert.deepEqual((await copy.get('allTasks'))?.value, TASKS);
  });

  test('megabyte values round-trip (a sketch body)', async () => {
    const big = 'x'.repeat(3_000_000);
    const factory = new IDBFactory();
    const copy = createSavedCopy({ app: 'notegeek', userId: 'chef', factory });
    await copy.put('note:1', { id: '1', content: big });
    await copy.close();
    const again = createSavedCopy({ app: 'notegeek', userId: 'chef', factory });
    assert.equal((await again.get('note:1')).value.content.length, 3_000_000);
    await again.close();
  });
});

describe('forgetSavedCopy', () => {
  test('a deliberate sign-out removes everything the app kept', async () => {
    const factory = new IDBFactory();
    const copy = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    await copy.put('allTasks', TASKS);
    await copy.close();

    assert.equal(await forgetSavedCopy({ app: 'todogeek', factory }), true);
    assert.equal((await factory.databases()).some((d) => d.name === DB_PREFIX + 'todogeek'), false);
  });

  test('an open handle lets go, and can be used again afterwards', async () => {
    const factory = new IDBFactory();
    const copy = createSavedCopy({ app: 'todogeek', userId: 'chef', factory });
    await copy.put('allTasks', TASKS);
    await forgetSavedCopy({ app: 'todogeek', factory });
    assert.equal(await copy.get('allTasks'), null, 'memory is not consulted while a device store exists');
    assert.equal(await copy.put('allTasks', TASKS), true);
    await copy.close();
  });

  test('no IndexedDB: answers false, does not throw', async () => {
    assert.equal(await forgetSavedCopy({ app: 'todogeek', factory: null }), false);
  });
});

describe('requestPersistence', () => {
  test('already persistent: true without asking', async () => {
    let asked = 0;
    const storage = { persisted: async () => true, persist: async () => { asked += 1; return true; } };
    assert.equal(await requestPersistence(storage), true);
    assert.equal(asked, 0);
  });
  test('asks, and reports the answer', async () => {
    assert.equal(await requestPersistence({ persisted: async () => false, persist: async () => true }), true);
    assert.equal(await requestPersistence({ persisted: async () => false, persist: async () => false }), false);
  });
  test('no storage API, or one that throws: false', async () => {
    assert.equal(await requestPersistence(null), false);
    assert.equal(await requestPersistence({ persist: async () => { throw new Error('nope'); } }), false);
  });
});
