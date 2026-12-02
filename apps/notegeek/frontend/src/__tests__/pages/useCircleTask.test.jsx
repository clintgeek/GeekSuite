/**
 * useCircleTask — circled ink to one TodoGeek task: read without a noteId,
 * created once, remembered on the sketch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { CREATE_TODO_TASK, RECORD_SKETCH_TASKS_SENT } from '../../graphql/mutations';
import { CIRCLE_CREATE_FAILED, CIRCLE_NOTHING_READ, CIRCLE_READ_TIMEOUT_MS, useCircleTask } from '../../pages/noteEditor/useCircleTask';
import { lineKey, looseKey } from '../../utils/journalLines';

const apollo = vi.hoisted(() => ({ mutations: new Map() }));
vi.mock('@apollo/client', async () => {
  const actual = await vi.importActual('@apollo/client');
  return { ...actual, useMutation: (doc) => [(...args) => apollo.mutations.get(doc)(...args)] };
});

const CROP = { shapeIds: ['shape:a'], image: { base64: 'QUJD', mediaType: 'image/png' } };

describe('useCircleTask', () => {
  let createTask;
  let recordSent;
  let deps;
  const mount = (over = {}) => {
    deps = {
      title: 'Garage',
      savedNoteIdRef: { current: 'n1' },
      tagsRef: { current: [] },
      oneOnOneTagRef: { current: 'fd/1on1' },
      sketchApiRef: { current: { clearLasso: vi.fn() } },
      settleSave: vi.fn(async () => true),
      transcribeSketchMutation: vi.fn(async () => ({ data: { transcribeSketch: { text: '* call Bob friday' } } })),
      transcribeErrorMessage: vi.fn(() => 'Could not reach the server. Your handwriting is unchanged.'),
      setTranscriptView: vi.fn(),
      notify: vi.fn(),
      ...over,
    };
    return renderHook(() => useCircleTask(deps));
  };
  const open = async (result, phase = 'ready') => {
    act(() => { result.current.openCircleTask(CROP); });
    await waitFor(() => expect(result.current.circle?.phase).toBe(phase));
  };

  beforeEach(() => {
    createTask = vi.fn(async () => ({ data: { createTask: { id: 't1', content: 'call Bob' } } }));
    recordSent = vi.fn(async () => ({ data: { recordSketchTasksSent: { status: 'done', sentTaskKeys: ['k'] } } }));
    apollo.mutations.set(CREATE_TODO_TASK, createTask);
    apollo.mutations.set(RECORD_SKETCH_TASKS_SENT, recordSent);
  });

  it('reads the crop WITHOUT a noteId (the crop is not the page), with a timeout, and shows the words without their mark', async () => {
    const { result } = mount();
    expect(result.current.circle).toBeNull();
    act(() => { result.current.openCircleTask(CROP); });
    expect(result.current.circle).toMatchObject({ crop: CROP, phase: 'reading', text: '' });
    await waitFor(() => expect(result.current.circle.phase).toBe('ready'));
    expect(result.current.circle.text).toBe('call Bob friday');
    expect(deps.transcribeSketchMutation).toHaveBeenCalledTimes(1);
    const call = deps.transcribeSketchMutation.mock.calls[0][0];
    expect(call.variables).toEqual({ image: 'QUJD', mediaType: 'image/png', source: 'sketch' });
    expect(call.variables).not.toHaveProperty('noteId');
    expect(call.context).toEqual({ timeoutMs: CIRCLE_READ_TIMEOUT_MS });
    // Reading alone creates nothing.
    expect(createTask).not.toHaveBeenCalled();
  });

  it('adds ONE task built like Send tasks builds one: the note it came from, an idempotency key, then the sketch remembers the line', async () => {
    const { result } = mount();
    await open(result);
    act(() => { result.current.setCircleText('call Bob friday !high'); });
    await act(async () => { await result.current.createCircleTask(); });

    expect(createTask).toHaveBeenCalledTimes(1);
    const { variables } = createTask.mock.calls[0][0];
    expect(variables.content).toBe('call Bob');
    expect(variables.priority).toBe(1);
    expect(variables.signifier).toBe('*');
    expect(variables.dueDate).toBeTruthy();
    expect(variables.note).toBe(`From handwritten note: Garage — ${window.location.origin}/notes/n1`);
    expect(variables.clientId).toMatch(/^ng:circle:/);

    expect(recordSent).toHaveBeenCalledTimes(1);
    const sent = recordSent.mock.calls[0][0].variables;
    expect(sent.noteId).toBe('n1');
    expect(sent.keys).toEqual(expect.arrayContaining([lineKey('task', 'call Bob friday'), looseKey('call Bob friday !high')]));
    expect(deps.setTranscriptView).toHaveBeenCalledWith({ status: 'done', sentTaskKeys: ['k'] });

    expect(result.current.circle).toBeNull();
    expect(deps.sketchApiRef.current.clearLasso).toHaveBeenCalledTimes(1);
    expect(deps.notify).toHaveBeenCalledWith('Added to TodoGeek.', { tone: 'success' });
  });

  it('a task with no date written is due today', async () => {
    const { result } = mount({ transcribeSketchMutation: vi.fn(async () => ({ data: { transcribeSketch: { text: 'order screws' } } })) });
    await open(result);
    await act(async () => { await result.current.createCircleTask(); });
    const { dueDate } = createTask.mock.calls[0][0].variables;
    const today = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    expect(String(dueDate instanceof Date ? dueDate.toISOString() : dueDate)).toContain(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`);
  });

  it('a failed add keeps the dialog and the words, and the retry carries the SAME key; a new circle gets a new one', async () => {
    createTask.mockRejectedValueOnce(new Error('network'));
    const { result } = mount();
    await open(result);
    await act(async () => { await result.current.createCircleTask(); });
    expect(result.current.circle).toMatchObject({ phase: 'ready', creating: false, createError: CIRCLE_CREATE_FAILED, text: 'call Bob friday' });
    expect(recordSent).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.sketchApiRef.current.clearLasso).not.toHaveBeenCalled();

    await act(async () => { await result.current.createCircleTask(); });
    expect(createTask).toHaveBeenCalledTimes(2);
    const first = createTask.mock.calls[0][0].variables.clientId;
    expect(createTask.mock.calls[1][0].variables.clientId).toBe(first);
    expect(result.current.circle).toBeNull();

    await open(result);
    await act(async () => { await result.current.createCircleTask(); });
    expect(createTask.mock.calls[2][0].variables.clientId).not.toBe(first);
  });

  it('a new note is saved first, so the task can say where it came from', async () => {
    const savedNoteIdRef = { current: null };
    const settleSave = vi.fn(async () => { savedNoteIdRef.current = 'n9'; return true; });
    const { result } = mount({ savedNoteIdRef, settleSave });
    await open(result);
    await act(async () => { await result.current.createCircleTask(); });
    expect(settleSave).toHaveBeenCalledTimes(1);
    expect(createTask.mock.calls[0][0].variables.note).toContain('/notes/n9');
    expect(recordSent.mock.calls[0][0].variables.noteId).toBe('n9');
  });

  it('a 1:1 note\'s task carries the person\'s tag', async () => {
    const { result } = mount({ tagsRef: { current: ['fd/1on1/sam'] } });
    await open(result);
    await act(async () => { await result.current.createCircleTask(); });
    expect(createTask.mock.calls[0][0].variables.tags).toContain('fd/1on1/sam');
  });

  it('losing the "already sent" memory does not lose the task', async () => {
    recordSent.mockRejectedValueOnce(new Error('network'));
    const { result } = mount();
    await open(result);
    await act(async () => { await result.current.createCircleTask(); });
    expect(result.current.circle).toBeNull();
    expect(deps.notify).toHaveBeenCalledWith('Added to TodoGeek.', { tone: 'success' });
  });

  it('nothing read, or a reading that failed: said in words, no task, and Try again reads the same crop', async () => {
    const transcribeSketchMutation = vi.fn()
      .mockResolvedValueOnce({ data: { transcribeSketch: { text: '[no writing]' } } })
      .mockRejectedValueOnce(Object.assign(new Error('x'), { networkError: { statusCode: 503 } }))
      .mockResolvedValueOnce({ data: { transcribeSketch: { text: 'call Bob' } } });
    const { result } = mount({ transcribeSketchMutation });
    await open(result, 'failed');
    expect(result.current.circle.message).toBe(CIRCLE_NOTHING_READ);
    await act(async () => { await result.current.createCircleTask(); });
    expect(createTask).not.toHaveBeenCalled();

    act(() => { result.current.retryCircleTask(); });
    await waitFor(() => expect(result.current.circle.message).toBe('Could not reach the server. Your handwriting is unchanged.'));
    expect(result.current.circle.phase).toBe('failed');

    act(() => { result.current.retryCircleTask(); });
    await waitFor(() => expect(result.current.circle.phase).toBe('ready'));
    expect(transcribeSketchMutation.mock.calls[2][0].variables.image).toBe('QUJD');
  });

  it('closing makes no task and takes the mark off the page', async () => {
    const { result } = mount();
    await open(result);
    act(() => { result.current.closeCircleTask(); });
    expect(result.current.circle).toBeNull();
    expect(deps.sketchApiRef.current.clearLasso).toHaveBeenCalledTimes(1);
    expect(createTask).not.toHaveBeenCalled();
  });

  it('a slow reading of an earlier circle never lands on the next one', async () => {
    const answers = [];
    const transcribeSketchMutation = vi.fn(() => new Promise((resolve) => { answers.push(resolve); }));
    const { result } = mount({ transcribeSketchMutation });
    act(() => { result.current.openCircleTask(CROP); });
    const second = { shapeIds: ['shape:b'], image: { base64: 'REVG', mediaType: 'image/png' } };
    act(() => { result.current.openCircleTask(second); });
    await act(async () => { answers[1]({ data: { transcribeSketch: { text: 'the second circle' } } }); });
    await waitFor(() => expect(result.current.circle.phase).toBe('ready'));
    await act(async () => { answers[0]({ data: { transcribeSketch: { text: 'the first circle' } } }); });
    expect(result.current.circle).toMatchObject({ crop: second, phase: 'ready', text: 'the second circle' });
  });

  it('a circle that could not be turned into a picture is a warning, not a dialog', () => {
    const { result } = mount();
    act(() => { result.current.handleLassoError('That is too much writing to read at once. Circle a smaller part.'); });
    expect(deps.notify).toHaveBeenCalledWith('That is too much writing to read at once. Circle a smaller part.', { tone: 'warning' });
    expect(result.current.circle).toBeNull();
  });
});
