/**
 * todogeekCollections.test.js
 *
 * Covers what is still live of TodoGeek *collections* (the collection CRUD
 * operations and Collection type were removed; the Collection model remains):
 *   1. An undated collection entry is excluded from the daily/weekly/monthly
 *      log — including the undated carry-forward float.
 *   2. A *dated* collection entry appears in the daily log like any other
 *      dated task (the bridge between a collection and the log).
 *   3. collectionId is settable and clearable via updateTask, and a task can
 *      never be filed into somebody else's collection.
 */

import mongoose from 'mongoose';

const { default: Task } = await import('../graphql/todogeek/models/Task.js');
const { default: Collection } = await import('../graphql/todogeek/models/Collection.js');
const { default: taskService } = await import('../graphql/todogeek/services/taskService.js');
const { resolvers } = await import('../graphql/todogeek/resolvers.js');

const ALICE = new mongoose.Types.ObjectId();
const BOB = new mongoose.Types.ObjectId();
const ctx = (userId) => (userId ? { user: { id: String(userId) } } : {});

const makeCollection = (overrides = {}) =>
  Collection.create({ name: 'Books to Read', createdBy: ALICE, ...overrides });

const makeTask = (overrides = {}) =>
  Task.create({
    content: 'a task',
    createdBy: ALICE,
    originalDate: new Date('2026-01-05T00:00:00Z'),
    ...overrides,
  });

beforeAll(async () => {
  await Task.db.asPromise();
}, 60000);

afterEach(async () => {
  await Task.deleteMany({});
  await Collection.deleteMany({});
});

afterAll(async () => {
  await Task.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

describe('collection entries stay out of the log until dated', () => {
  test('an undated collection entry is excluded from the daily view and its carry-forward', async () => {
    const c = await makeCollection();
    await makeTask({
      content: 'read Dune',
      collectionId: c._id,
      dueDate: null,
      status: 'pending',
      createdAt: new Date('2026-01-05T00:00:00Z'),
    });
    // An identically shaped task with no collection DOES float, for contrast.
    await makeTask({
      content: 'undated floater',
      dueDate: null,
      status: 'pending',
      createdAt: new Date('2026-01-05T00:00:00Z'),
    });

    const sameDay = await taskService.getTasksForDateRange({
      userId: ALICE,
      startDate: '2026-01-05',
      endDate: '2026-01-05',
      viewType: 'daily',
    });
    expect(sameDay.some((t) => t.content === 'read Dune')).toBe(false);
    expect(sameDay.some((t) => t.content === 'undated floater')).toBe(true);

    const daysLater = await taskService.getTasksForDateRange({
      userId: ALICE,
      startDate: '2026-01-12',
      endDate: '2026-01-12',
      viewType: 'daily',
    });
    expect(daysLater.some((t) => t.content === 'read Dune')).toBe(false);
    expect(daysLater.some((t) => t.content === 'undated floater')).toBe(true);
  });

  test('undated collection entries are excluded from the weekly and monthly views too', async () => {
    const c = await makeCollection();
    await makeTask({ content: 'read Dune', collectionId: c._id, dueDate: null });

    for (const viewType of ['weekly', 'monthly']) {
      const tasks = await taskService.getTasksForDateRange({
        userId: ALICE,
        startDate: '2026-01-05',
        endDate: '2026-01-05',
        viewType,
      });
      expect(tasks.some((t) => t.content === 'read Dune')).toBe(false);
    }
  });

  test('a completed undated collection entry does not surface in the log either', async () => {
    const c = await makeCollection();
    const done = await makeTask({
      content: 'read Piranesi',
      collectionId: c._id,
      dueDate: null,
      status: 'completed',
      completedAt: new Date('2026-01-05T12:00:00Z'),
    });
    await Task.updateOne({ _id: done._id }, { $set: { updatedAt: new Date('2026-01-05T12:00:00Z') } });

    const sameDay = await taskService.getTasksForDateRange({
      userId: ALICE,
      startDate: '2026-01-05',
      endDate: '2026-01-05',
      viewType: 'daily',
    });
    expect(sameDay.some((t) => t.content === 'read Piranesi')).toBe(false);
  });

  test('a DATED collection entry appears in the daily log like any other dated task', async () => {
    const c = await makeCollection();
    await makeTask({
      content: 'start Dune',
      collectionId: c._id,
      dueDate: new Date('2026-01-05T09:00:00Z'),
    });

    const sameDay = await taskService.getTasksForDateRange({
      userId: ALICE,
      startDate: '2026-01-05',
      endDate: '2026-01-05',
      viewType: 'daily',
    });
    const found = sameDay.find((t) => t.content === 'start Dune');
    expect(found).toBeDefined();
    expect(String(found.collectionId)).toBe(String(c._id));

    // And it carries forward while it stays pending, like any overdue task.
    const later = await taskService.getTasksForDateRange({
      userId: ALICE,
      startDate: '2026-01-08',
      endDate: '2026-01-08',
      viewType: 'daily',
    });
    expect(later.some((t) => t.content === 'start Dune')).toBe(true);
  });
});

describe('filing tasks into collections', () => {
  test('collectionId is settable and clearable through updateTask', async () => {
    const c = await makeCollection();
    const other = await makeCollection({ name: 'Project X' });
    const t = await makeTask({ content: 'Dune' });

    const filed = await resolvers.Mutation.updateTask(
      null,
      { id: String(t._id), input: { collectionId: String(c._id) } },
      ctx(ALICE)
    );
    expect(String(filed.collectionId)).toBe(String(c._id));

    const moved = await resolvers.Mutation.updateTask(
      null,
      { id: String(t._id), input: { collectionId: String(other._id) } },
      ctx(ALICE)
    );
    expect(String(moved.collectionId)).toBe(String(other._id));

    const cleared = await resolvers.Mutation.updateTask(
      null,
      { id: String(t._id), input: { collectionId: null } },
      ctx(ALICE)
    );
    expect(cleared.collectionId).toBeNull();
    expect((await Task.findById(t._id)).collectionId).toBeNull();
  });

  test('createTask files a new task into a collection', async () => {
    const c = await makeCollection();
    const created = await resolvers.Mutation.createTask(
      null,
      { content: 'read Dune', collectionId: String(c._id) },
      ctx(ALICE)
    );
    expect(String(created.collectionId)).toBe(String(c._id));

    const entries = await Task.find({ collectionId: c._id, createdBy: ALICE });
    expect(entries.map((t) => t.content)).toEqual(['read Dune']);
  });

  test('a task can never be filed into somebody else’s collection', async () => {
    const bobsCollection = await Collection.create({ name: 'Bob’s List', createdBy: BOB });
    const t = await makeTask();

    await expect(
      resolvers.Mutation.createTask(
        null,
        { content: 'sneaky', collectionId: String(bobsCollection._id) },
        ctx(ALICE)
      )
    ).rejects.toThrow('Collection not found');

    await expect(
      resolvers.Mutation.updateTask(
        null,
        { id: String(t._id), input: { collectionId: String(bobsCollection._id) } },
        ctx(ALICE)
      )
    ).rejects.toThrow('Collection not found');

    await expect(
      resolvers.Mutation.updateTask(
        null,
        { id: String(t._id), input: { collectionId: 'not-an-objectid' } },
        ctx(ALICE)
      )
    ).rejects.toThrow('Collection not found');

    expect((await Task.findById(t._id)).collectionId).toBeNull();
  });
});
