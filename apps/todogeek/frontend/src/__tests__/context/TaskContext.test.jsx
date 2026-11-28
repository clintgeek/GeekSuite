import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';

/**
 * A state-patching defect found in the 2026-09-05 going-over, from a fossil:
 * this context once stored tasks as an object keyed by date, and a callback
 * still assumed that shape long after every log query started returning a
 * plain array.
 *
 * `updateTask` only looked at top-level rows, so editing a step from its
 *    parent's expander left the old text on screen; and its object branch
 *    keyed the task by the *UTC* day of an instant `dueDate`, the same class
 *    BURN_REVIEW #8 fixed one file over.
 */

const mutate = vi.fn();
const query = vi.fn();

vi.mock('@apollo/client', async () => {
  const actual = await vi.importActual('@apollo/client');
  return {
    ...actual,
    useApolloClient: () => ({ mutate: (...a) => mutate(...a), query: (...a) => query(...a) }),
  };
});


import { TaskProvider, useTaskContext } from '../../context/TaskContext';

let api;
function Probe() {
  api = useTaskContext();
  return (
    <ul>
      {(Array.isArray(api.tasks) ? api.tasks : []).map((t) => (
        <li key={t.id} data-testid={`row-${t.id}`}>
          {t.content} — {t.dueDate ?? 'undated'}
          <ul>
            {(t.subtasks ?? []).map((c) => (
              <li key={c.id} data-testid={`step-${c.id}`}>{c.content}</li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

const DAILY = [
  {
    id: 't1',
    content: 'Call the roofer',
    status: 'pending',
    priority: null,
    dueDate: '2026-09-05T14:00:00.000Z',
    subtasks: [{ id: 's1', content: 'Find the number', status: 'pending' }],
  },
];

function renderProvider() {
  return render(
    <TaskProvider>
      <Probe />
    </TaskProvider>
  );
}

async function loadDaily() {
  query.mockResolvedValue({ data: { allTasks: DAILY } });
  renderProvider();
  await act(async () => {
    await api.fetchTasks('year');
  });
  await screen.findByTestId('row-t1');
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TaskContext.updateTask', () => {
  it('patches a step in its parent’s subtasks array, not just top-level rows', async () => {
    await loadDaily();

    mutate.mockResolvedValue({
      data: { updateTask: { id: 's1', content: 'Find the roofer’s number', status: 'pending' } },
    });

    await act(async () => {
      await api.updateTask('s1', { content: 'Find the roofer’s number' });
    });

    await waitFor(() => {
      expect(screen.getByTestId('step-s1').textContent).toBe('Find the roofer’s number');
    });
  });

  it('keeps fields the mutation does not select instead of dropping them', async () => {
    await loadDaily();

    // The gateway's updateTask payload has no `subtasks` when only content
    // changed; replacing the object wholesale used to lose the steps.
    mutate.mockResolvedValue({
      data: { updateTask: { id: 't1', content: 'Call the roofer back', status: 'pending' } },
    });

    await act(async () => {
      await api.updateTask('t1', { content: 'Call the roofer back' });
    });

    await waitFor(() => {
      expect(screen.getByTestId('row-t1').textContent).toContain('Call the roofer back');
    });
    expect(screen.getByTestId('step-s1')).toBeInTheDocument();
  });
});

/**
 * `deleteTask` used to return `undefined` on success, on failure AND on the
 * user cancelling the recurring-scope prompt, so callers could not tell the
 * three apart. `ReviewPage` therefore marked a card reviewed whatever
 * happened: a failed delete still removed it from the queue, the run said
 * "all done", and the task came back the next day.
 *
 * The contract is what the fix is, so it is asserted here on the real
 * context rather than against a re-implementation of the caller.
 */
describe('TaskContext.deleteTask reports its outcome', () => {
  it('returns true when the server confirmed the delete', async () => {
    await loadDaily();
    mutate.mockResolvedValue({ data: { deleteTask: { success: true } } });

    let result;
    await act(async () => {
      result = await api.deleteTask('t1', 'THIS_INSTANCE');
    });

    expect(result).toBe(true);
  });

  it('returns false when the mutation fails — it used to be indistinguishable', async () => {
    await loadDaily();
    mutate.mockRejectedValue(new Error('network down'));

    let result;
    await act(async () => {
      result = await api.deleteTask('t1', 'THIS_INSTANCE');
    });

    expect(result).toBe(false);
  });

  it('leaves the row on screen when the delete failed', async () => {
    // The rollback half: a failed delete must not look like a successful one
    // in the list either.
    await loadDaily();
    mutate.mockRejectedValue(new Error('network down'));

    await act(async () => {
      await api.deleteTask('t1', 'THIS_INSTANCE');
    });

    expect(screen.getByTestId('row-t1')).toBeInTheDocument();
  });

  it('removes the row when the delete succeeded', async () => {
    await loadDaily();
    mutate.mockResolvedValue({ data: { deleteTask: { success: true } } });

    await act(async () => {
      await api.deleteTask('t1', 'THIS_INSTANCE');
    });

    expect(screen.queryByTestId('row-t1')).not.toBeInTheDocument();
  });
});

describe('TaskContext.fetchTasks — a failed read is said once (UX review 2026-11-18 #10)', () => {
  it('returns the failure for the page to say, and puts nothing on `error` (which would be toasted too)', async () => {
    query.mockRejectedValue(new Error('Service unavailable'));
    renderProvider();
    let result;
    await act(async () => {
      result = await api.fetchTasks('year');
    });
    expect(result.status).toBe('error');
    expect(api.error).toBeNull();
  });
});
