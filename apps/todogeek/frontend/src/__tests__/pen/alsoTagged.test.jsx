/**
 * "Also tagged": with a tag filter on, the notes and things under the same
 * tag, as one line and a list of links. Tags from the rest of the suite are
 * offered when writing. Both are extras: nothing read, nothing shown.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';

const pen = {};
vi.mock('../../context/PenContext', () => ({ usePen: () => pen }));
const answers = {};
const asked = [];
vi.mock('@apollo/client', async () => {
  const actual = await vi.importActual('@apollo/client');
  return {
    ...actual,
    useQuery: (doc, opts = {}) => {
      const name = doc.definitions[0].name.value;
      asked.push({ name, ...opts });
      return { data: opts.skip ? undefined : answers[name] };
    },
  };
});

const { SuiteTagsProvider, useTagOptions } = await import('../../context/SuiteTagsContext');
const { default: AlsoTagged } = await import('../../components/pen/AlsoTagged');

const ITEMS = [
  { app: 'notegeek', id: 'n1', title: 'Roof quotes', snippet: 'Three roofers, two called back', url: 'https://notegeek.clintgeek.com/notes/n1' },
  { app: 'notegeek', id: 'n2', title: 'Permit timeline', snippet: null, url: 'https://notegeek.clintgeek.com/notes/n2' },
  { app: 'thinggeek', id: 'th1', title: 'Extension ladder', snippet: null, url: 'https://thinggeek.clintgeek.com/thing/th1' },
];

const Options = () => <div data-testid="options">{useTagOptions().join(' ')}</div>;
const mount = ({ provider = true } = {}) => {
  const inner = <><AlsoTagged /><Options /></>;
  return render(
    <ThemeProvider theme={createTodoTheme('light')}>
      {provider ? <SuiteTagsProvider>{inner}</SuiteTagsProvider> : inner}
    </ThemeProvider>,
  );
};

beforeEach(() => {
  asked.length = 0;
  Object.keys(answers).forEach((k) => delete answers[k]);
  Object.assign(pen, { tagFilter: null, corpus: [{ id: 't1', tags: ['work'] }, { id: 't2', tags: ['House'] }, { id: 't3', tags: ['work'] }] });
});

describe('Also tagged', () => {
  it('no filter: no line, and the other apps are not asked', () => {
    answers.TaggedAcross = { taggedAcross: ITEMS };
    mount();
    expect(screen.queryByText(/Also tagged/)).toBeNull();
    expect(asked.find((q) => q.name === 'TaggedAcross').skip).toBe(true);
  });

  it('a filter: asks NoteGeek and ThingGeek for the tag, and says what it found', () => {
    pen.tagFilter = 'House';
    answers.TaggedAcross = { taggedAcross: ITEMS };
    mount();
    const q = asked.find((x) => x.name === 'TaggedAcross');
    expect(q.variables).toEqual({ tag: 'house', apps: ['notegeek', 'thinggeek'] });
    expect(q.skip).toBe(false);
    expect(screen.getByRole('button', { name: 'Also tagged: 2 notes · 1 thing' })).toBeInTheDocument();
  });

  it('the line opens the list; each line is a link to the note or the thing', () => {
    pen.tagFilter = 'house';
    answers.TaggedAcross = { taggedAcross: ITEMS };
    mount();
    fireEvent.click(screen.getByRole('button', { name: /Also tagged/ }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('link', { name: /Roof quotes/ })).toHaveAttribute('href', 'https://notegeek.clintgeek.com/notes/n1');
    expect(within(sheet).getByRole('link', { name: 'Extension ladder' })).toHaveAttribute('href', 'https://thinggeek.clintgeek.com/thing/th1');
    expect(within(sheet).getByText('Three roofers, two called back')).toBeInTheDocument();
  });

  it('only things: says only things', () => {
    pen.tagFilter = 'house';
    answers.TaggedAcross = { taggedAcross: ITEMS.slice(2) };
    mount();
    expect(screen.getByRole('button', { name: 'Also tagged: 1 thing' })).toBeInTheDocument();
  });

  it('nothing found, or the read failed: no line and no message', () => {
    pen.tagFilter = 'house';
    answers.TaggedAcross = { taggedAcross: [] };
    const { unmount } = mount();
    expect(screen.queryByText(/Also tagged/)).toBeNull();
    unmount();
    delete answers.TaggedAcross; // errorPolicy "ignore": a failed read is no data
    mount();
    expect(screen.queryByText(/Also tagged/)).toBeNull();
  });

  it('without the provider (a page on its own) there is nothing to show', () => {
    pen.tagFilter = 'house';
    mount({ provider: false });
    expect(screen.queryByText(/Also tagged/)).toBeNull();
    expect(screen.getByTestId('options')).toHaveTextContent('work house');
  });
});

describe('tags to offer when writing', () => {
  it('this list\'s tags, most used first, then the rest of the suite\'s', () => {
    answers.SuiteTags = { suiteTags: [{ tag: 'recipes', total: 9 }, { tag: 'work', total: 5 }, { tag: 'house/garage', total: 2 }] };
    mount();
    expect(screen.getByTestId('options')).toHaveTextContent('work house recipes house/garage');
  });

  it('the suite read failed: this list\'s tags alone', () => {
    mount();
    expect(screen.getByTestId('options')).toHaveTextContent('work house');
  });
});
