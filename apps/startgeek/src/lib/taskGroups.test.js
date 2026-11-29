import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isImportant, taskGroups } from './taskGroups.js'

const t = (id, extra = {}) => ({ id, content: id, status: 'pending', ...extra })

test('an event dated today shows once, first, and is counted once', () => {
  const standup = t('ev', { signifier: '@', dueDate: '2026-11-29T15:00:00Z' })
  const g = taskGroups({
    events: [standup],
    due: [t('a', { dueDate: '2026-11-29' }), standup, t('undated', { dueDate: null })],
    overdue: [],
    upcoming: [t('u', { dueDate: '2026-12-02' })],
  })
  assert.deepEqual(g.today.map((x) => x.id), ['ev', 'a', 'undated'])
  assert.equal(g.total, 4)
})

test('a task with no date is on Today, never Overdue', () => {
  const g = taskGroups({
    events: [],
    due: [t('undated')],
    overdue: [t('late', { dueDate: '2026-11-20' }), t('stray', { dueDate: null })],
    upcoming: [],
  })
  assert.deepEqual(g.overdue.map((x) => x.id), ['late'])
  assert.deepEqual(g.today.map((x) => x.id), ['undated', 'stray'])
})

test('missing lists are empty groups', () => {
  assert.deepEqual(taskGroups(undefined), { overdue: [], today: [], upcoming: [], total: 0 })
})

test('isImportant: priority 1 or the old leading !, and nothing else', () => {
  assert.equal(isImportant({ priority: 1 }), true)
  assert.equal(isImportant({ signifier: '!' }), true)
  assert.equal(isImportant({ priority: 2 }), false)
  assert.equal(isImportant({ priority: 3 }), false)
  assert.equal(isImportant({}), false)
})
