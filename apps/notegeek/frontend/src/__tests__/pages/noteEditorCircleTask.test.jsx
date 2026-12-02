import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createNoteTheme } from '../../theme/createAppTheme';

vi.setConfig({ testTimeout: 20000 });

/**
 * "Circle to make a task", wired into the page. The lasso itself is tested in
 * HandwrittenEditor.test, the reading and the task in useCircleTask.test;
 * here: a handwritten note's editor is GIVEN the lasso, a circle opens the
 * confirm step, "Add to TodoGeek" makes one task, and the sketch is never
 * written to. Apollo is mocked at the hook level and the editor is a stand-in,
 * as in noteEditorSketchTranscribe.test.jsx.
 */

const updateNote = vi.fn();
const transcribeSketch = vi.fn();
const createTodoTask = vi.fn();
const recordSketchTasksSent = vi.fn();
const notify = vi.fn();
const clearLasso = vi.fn();
const note = { current: null };
const editorProps = { current: null };

const SNAPSHOT = JSON.stringify({
  store: { 'page:page': { id: 'page:page', typeName: 'page' }, 'shape:a': { id: 'shape:a', typeName: 'shape', type: 'draw' } },
  schema: {},
});
const base = { id: 'n-1', title: 'Tuesday', tags: [], isLocked: false, isEncrypted: false, createdAt: '2026-09-20T12:00:00.000Z', updatedAt: '2026-09-20T12:00:00.000Z' };

vi.mock('@apollo/client', async () => {
  const actual = await vi.importActual('@apollo/client');
  return {
    ...actual,
    useQuery: (doc) => {
      const name = doc?.definitions?.[0]?.name?.value;
      if (name === 'GetNoteById') return { data: { note: note.current }, loading: false, error: undefined };
      return { data: undefined, loading: false, error: undefined };
    },
    useMutation: (doc) => {
      const name = doc?.definitions?.[0]?.name?.value;
      const fn = {
        UpdateNote: updateNote,
        TranscribeSketch: transcribeSketch,
        CreateTodoTask: createTodoTask,
        RecordSketchTasksSent: recordSketchTasksSent,
      }[name] || vi.fn().mockResolvedValue({ data: {} });
      return [fn, { loading: false }];
    },
  };
});

vi.mock('@geeksuite/ui', async () => {
  const actual = await vi.importActual('@geeksuite/ui');
  return { ...actual, useToast: () => ({ notify }) };
});

vi.mock('../../components/notes/NoteTypeRouter', async () => {
  const actual = await vi.importActual('../../components/notes/NoteTypeRouter');
  const React = await vi.importActual('react');
  function FakeEditor(props) {
    editorProps.current = props;
    const { sketchApiRef } = props;
    React.useEffect(() => {
      if (!sketchApiRef) return undefined;
      sketchApiRef.current = { exportPng: vi.fn(), hasShapes: () => true, clearLasso };
      return () => { sketchApiRef.current = null; };
    }, [sketchApiRef]);
    return (
      <div data-testid="editor">
        {props.onLasso ? (
          <button type="button" onClick={() => props.onLasso({ shapeIds: ['shape:a'], image: { base64: 'QUJD', mediaType: 'image/png' } })}>
            circle
          </button>
        ) : null}
      </div>
    );
  }
  return { ...actual, default: FakeEditor };
});

import NoteEditorPage from '../../pages/NoteEditorPage';

const renderEditor = () => render(
  <ThemeProvider theme={createNoteTheme('light')}>
    <MemoryRouter initialEntries={['/notes/n-1/edit']}>
      <Routes>
        <Route path="/notes/:id/edit" element={<NoteEditorPage />} />
        <Route path="/notes/:id" element={<div>viewer</div>} />
      </Routes>
    </MemoryRouter>
  </ThemeProvider>
);

beforeEach(() => {
  [updateNote, transcribeSketch, createTodoTask, recordSketchTasksSent, notify, clearLasso].forEach((fn) => fn.mockReset());
  editorProps.current = null;
  transcribeSketch.mockResolvedValue({ data: { transcribeSketch: { text: '• call the roofer' } } });
  createTodoTask.mockResolvedValue({ data: { createTask: { id: 't1', content: 'call the roofer' } } });
  recordSketchTasksSent.mockResolvedValue({ data: { recordSketchTasksSent: null } });
});

describe('NoteEditorPage: circle to make a task', () => {
  it('a handwritten note: a circle opens the confirm step, and Add to TodoGeek makes one task from this note', async () => {
    note.current = { ...base, type: 'handwritten', content: SNAPSHOT };
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'circle' }));

    expect(await screen.findByRole('dialog', { name: /Make this a task\?/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('circle-task-text')).toHaveValue('call the roofer'));
    // The crop is read on its own: never stored as this page's transcript.
    expect(transcribeSketch.mock.calls[0][0].variables).toEqual({ image: 'QUJD', mediaType: 'image/png', source: 'sketch' });
    expect(createTodoTask).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Add to TodoGeek' }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Added to TodoGeek.', { tone: 'success' }));
    expect(createTodoTask).toHaveBeenCalledTimes(1);
    const { variables } = createTodoTask.mock.calls[0][0];
    expect(variables.content).toBe('call the roofer');
    expect(variables.note).toContain('From handwritten note: Tuesday');
    expect(variables.note).toContain('/notes/n-1');
    expect(recordSketchTasksSent.mock.calls[0][0].variables.noteId).toBe('n-1');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Make this a task\?/ })).not.toBeInTheDocument());
    expect(clearLasso).toHaveBeenCalled();
    // The handwriting is never written to.
    expect(updateNote).not.toHaveBeenCalled();
  });

  it('Cancel makes no task and takes the mark off the page', async () => {
    note.current = { ...base, type: 'handwritten', content: SNAPSHOT };
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'circle' }));
    await screen.findByTestId('circle-task-text');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Make this a task\?/ })).not.toBeInTheDocument());
    expect(createTodoTask).not.toHaveBeenCalled();
    expect(clearLasso).toHaveBeenCalledTimes(1);
  });

  it('a typed note\'s editor is not given a lasso', async () => {
    note.current = { ...base, type: 'markdown', content: 'hello' };
    renderEditor();
    await screen.findByTestId('editor');
    expect(editorProps.current.onLasso).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'circle' })).not.toBeInTheDocument();
  });
});
