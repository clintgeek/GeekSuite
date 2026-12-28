// Addresses complete as you type (READING_SPEC R3): the chip field and its pure parts.
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import RecipientField from '../RecipientField.jsx';
import { enterChoice, isWholeRecipient, joinRecipients, takeRecipients } from '../recipients.js';

const ann = { name: 'Ann Lee', address: 'ann@x.test' };
const anders = { name: '', address: 'anders@y.test' };

describe('the pure parts', () => {
  it('typing: what is before the last comma is finished; a whole address followed by a space is too', () => {
    expect(takeRecipients('a@x.test, bo')).toEqual({ chips: [{ name: '', address: 'a@x.test' }], text: 'bo' });
    expect(takeRecipients('a@x.test,')).toEqual({ chips: [{ name: '', address: 'a@x.test' }], text: '' });
    expect(takeRecipients('a@x.test ')).toEqual({ chips: [{ name: '', address: 'a@x.test' }], text: '' });
    expect(takeRecipients('Bob <b@y.test> ')).toEqual({ chips: [{ name: 'Bob', address: 'b@y.test' }], text: '' });
    // Not finished: an address still being typed, and a name with a space in it.
    expect(takeRecipients('a@x.te')).toEqual({ chips: [], text: 'a@x.te' });
    expect(takeRecipients('Bob ')).toEqual({ chips: [], text: 'Bob ' });
  });
  it('pasting whole recipients finishes all of them; pasting anything else is typing', () => {
    expect(takeRecipients('a@x.test, Bob <b@y.test>', { pasted: true })).toEqual({ chips: [{ name: '', address: 'a@x.test' }, { name: 'Bob', address: 'b@y.test' }], text: '' });
    expect(takeRecipients('a@x.test\nb@y.test;c@z.test', { pasted: true }).chips).toHaveLength(3);
    expect(takeRecipients('ann', { pasted: true })).toEqual({ chips: [], text: 'ann' });
  });
  it('the one string Compose keeps: chips, then what is still being typed', () => {
    expect(joinRecipients([ann, anders], ' bo ')).toBe('Ann Lee <ann@x.test>, anders@y.test, bo');
    expect(joinRecipients([], '')).toBe('');
    expect([isWholeRecipient('a@x.test'), isWholeRecipient('Bob <b@y.test>'), isWholeRecipient('a@x'), isWholeRecipient('a@x.test, b@y.test')]).toEqual([true, true, false, false]);
  });
  it('Enter takes the one arrowed to; else a whole typed address; else the first offered; else what is typed', () => {
    expect(enterChoice('an', [ann, anders], 1)).toBe(anders);
    expect(enterChoice('new@z.test', [ann], -1)).toEqual({ name: '', address: 'new@z.test' });
    expect(enterChoice('an', [ann, anders], -1)).toBe(ann);
    expect(enterChoice('an', [], -1)).toEqual({ name: '', address: 'an' });
    expect(enterChoice('', [], -1)).toBeNull();
  });
});

function Field({ start = '', suggest, rows }) {
  const [value, setValue] = React.useState(start);
  return (
    <ThemeProvider theme={createTheme()}>
      <label htmlFor="to">To</label>
      <RecipientField id="to" value={value} onChange={setValue} suggest={suggest} rows={rows} />
      <output data-testid="value">{value}</output>
      <button type="button" onClick={() => setValue('Dee <dee@x.test>, eve@x.test')}>fill</button>
    </ThemeProvider>
  );
}
const field = () => screen.getByLabelText('To');
const value = () => screen.getByTestId('value').textContent;
const chips = () => [...document.querySelectorAll('[data-chip]')].map((c) => c.textContent.replace(', not an address', ''));
const typeIn = (text) => fireEvent.change(field(), { target: { value: text } });
const people = (list) => vi.fn(async () => list);

it('a value that was there already is shown as chips, by name where there is one', () => {
  render(<Field start="Ann Lee <ann@x.test>, anders@y.test" />);
  expect(chips()).toEqual(['Ann Lee', 'anders@y.test']);
  expect(field().value).toBe('');
});

it('a value set from outside (a draft opening, a reply filled in) becomes chips', () => {
  render(<Field />);
  fireEvent.click(screen.getByText('fill'));
  expect(chips()).toEqual(['Dee', 'eve@x.test']);
});

it('typing two letters offers people; a tap adds the chip and the string Compose keeps', async () => {
  const suggest = people([ann, anders]);
  render(<Field suggest={suggest} />);
  typeIn('an');
  const options = await screen.findAllByRole('option');
  expect(suggest).toHaveBeenLastCalledWith('an');
  expect(options.map((o) => o.textContent)).toEqual(['Ann Leeann@x.test', 'anders@y.test']);
  expect(field()).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(options[0]);
  expect(chips()).toEqual(['Ann Lee']);
  expect(value()).toBe('Ann Lee <ann@x.test>');
  expect(field().value).toBe('');
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('Enter adds the first offered; the arrows choose another; Escape shuts the list and goes no further', async () => {
  const onEscape = vi.fn();
  render(<div onKeyDown={(e) => e.key === 'Escape' && onEscape()}><Field suggest={people([ann, anders])} /></div>);
  typeIn('an');
  await screen.findAllByRole('option');
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(onEscape).not.toHaveBeenCalled();
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(onEscape).toHaveBeenCalledTimes(1);
  typeIn('and');
  await screen.findAllByRole('option');
  fireEvent.keyDown(field(), { key: 'ArrowDown' });
  fireEvent.keyDown(field(), { key: 'ArrowDown' });
  expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(chips()).toEqual(['anders@y.test']);
  typeIn('an');
  await screen.findAllByRole('option');
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(chips()).toEqual(['anders@y.test', 'Ann Lee']);
});

it('someone already on the line is not offered again, and no more are shown than there are rows for', async () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ name: `P${i}`, address: `p${i}@x.test` }));
  render(<Field start="p0@x.test" suggest={people(many)} rows={4} />);
  typeIn('p');
  const options = await screen.findAllByRole('option');
  expect(options.map((o) => o.textContent)).toEqual(['P1p1@x.test', 'P2p2@x.test', 'P3p3@x.test', 'P4p4@x.test']);
});

it('with nobody to offer, a full address works as it always did: typed, it is in the string; a comma makes it a chip', async () => {
  render(<Field suggest={people([])} />);
  typeIn('new@z.test');
  expect(value()).toBe('new@z.test');
  expect(chips()).toEqual([]);
  typeIn('new@z.test,');
  expect(chips()).toEqual(['new@z.test']);
  expect(value()).toBe('new@z.test');
  typeIn('more@z.test ');
  expect(chips()).toEqual(['new@z.test', 'more@z.test']);
});

it('pasting "a@x.test, Bob <b@y.test>" makes two chips', () => {
  render(<Field />);
  fireEvent.paste(field(), { clipboardData: { getData: () => 'a@x.test, Bob <b@y.test>' } });
  expect(chips()).toEqual(['a@x.test', 'Bob']);
  expect(value()).toBe('a@x.test, Bob <b@y.test>');
});

it('Backspace in the empty field takes the last chip back to be edited; the × removes one', () => {
  render(<Field start="Ann Lee <ann@x.test>, anders@y.test" />);
  fireEvent.keyDown(field(), { key: 'Backspace' });
  expect(chips()).toEqual(['Ann Lee']);
  expect(field().value).toBe('anders@y.test');
  expect(value()).toBe('Ann Lee <ann@x.test>, anders@y.test');
  fireEvent.click(screen.getByLabelText('Remove Ann Lee'));
  expect(chips()).toEqual([]);
  expect(value()).toBe('anders@y.test');
});

it('something that is not an address becomes a chip marked as one, and stays in the string for Send to refuse', () => {
  render(<Field />);
  typeIn('not-an-address');
  fireEvent.blur(field());
  expect(chips()).toEqual(['not-an-address']);
  expect(document.querySelector('[data-chip]')).toHaveAttribute('data-bad');
  expect(screen.getByText(', not an address')).toBeInTheDocument();
  expect(value()).toBe('not-an-address');
});

it('only the latest answer is used: a slow answer for old text does not open the list', async () => {
  vi.useFakeTimers();
  try {
    const answers = [];
    const suggest = vi.fn(() => new Promise((resolve) => { answers.push(resolve); }));
    render(<Field suggest={suggest} />);
    typeIn('an');
    await act(async () => { vi.advanceTimersByTime(200); });
    typeIn('');
    await act(async () => { answers[0]([ann]); await Promise.resolve(); });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(suggest).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
