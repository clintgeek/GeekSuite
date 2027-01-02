/**
 * The one dialog that adds and edits a medication (2026-12-29: made short).
 *
 * It asks three things: what it is called (the drug-name lookup is a hint,
 * never a gate), its strength, and when it is taken: Morning, Afternoon,
 * Evening, Bedtime, or only when needed. "Not every day" is a closed
 * disclosure holding the weekday picker; "More" holds the type and what it is
 * for. What is saved is `times_of_day`, `schedule_kind` and `schedule_days`.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render as rtlRender, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GeekToastProvider } from '@geeksuite/ui';

process.env.TZ = 'America/Chicago';

vi.mock('../../services/medsService.js', () => {
  const medsService = Object.fromEntries(
    ['list', 'search', 'getDetails', 'save', 'update', 'remove', 'log', 'getLogsByDate', 'stop', 'restart', 'restore'].map((k) => [k, vi.fn()]),
  );
  return { medsService, default: medsService };
});

const { default: medsService } = await import('../../services/medsService.js');
const { default: Medications } = await import('../Medications.jsx');

const render = () => rtlRender(<MemoryRouter><GeekToastProvider><Medications /></GeekToastProvider></MemoryRouter>);

const MED = { id: 'm1', display_name: 'Lisinopril', med_type: 'rx', strength: '10 MG', rxcui: '29046', times_of_day: ['afternoon'], user_indications: ['blood pressure'] };

beforeEach(() => {
  vi.clearAllMocks();
  medsService.list.mockResolvedValue([]);
  medsService.search.mockResolvedValue([]);
  medsService.getDetails.mockResolvedValue({ strengths: [], suggested: [] });
  medsService.save.mockImplementation(async (p) => ({ id: 'new', ...p }));
  medsService.update.mockImplementation(async (id, p) => ({ id, ...p }));
});

const nameBox = () => screen.findByRole('textbox', { name: /What.s it called\?/ });
async function openAdd(name) {
  fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
  const box = await nameBox();
  if (name) fireEvent.change(box, { target: { value: name } });
  return box;
}
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const pressed = (name) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
const save = async (fn = medsService.save) => {
  press(/^Save$/);
  await waitFor(() => expect(fn).toHaveBeenCalled());
  return fn.mock.calls[0][fn === medsService.update ? 1 : 0];
};
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

describe('the short dialog', () => {
  it('asks the name, the strength and when; the weekdays and the rest are closed', async () => {
    render();
    await openAdd();
    expect(screen.getByLabelText('Strength')).toBeInTheDocument();
    expect(screen.getByText('When do you take it?')).toBeInTheDocument();
    for (const name of ['Morning', 'Afternoon', 'Evening', 'Bedtime', 'Only when I need it']) expect(pressed(name)).toBe('false');
    expect(screen.queryByRole('button', { name: 'Midday' })).toBeNull();
    expect(screen.queryByText('How often do you take it?')).toBeNull();
    expect(screen.getByRole('button', { name: 'Not every day' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Monday' })).toBeNull();
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Type')).toBeNull();
    expect(screen.queryByText('What it’s for')).toBeNull();
  });

  it('saves the times of day she picked, in the day’s order, as every day', async () => {
    render();
    await openAdd('Metformin');
    press('Bedtime');
    press('Morning');
    expect(await save()).toMatchObject({ display_name: 'Metformin', times_of_day: ['morning', 'bedtime'], schedule_kind: 'daily', schedule_days: [] });
  });

  it('Afternoon is the stored afternoon slot, and a time taps off again', async () => {
    render();
    await openAdd('Vitamin D');
    press('Morning');
    press('Afternoon');
    press('Morning');
    expect(pressed('Morning')).toBe('false');
    expect((await save()).times_of_day).toEqual(['afternoon']);
  });

  it('"Only when I need it" lets go of the times, hides the weekdays, and saves as needed', async () => {
    render();
    await openAdd('Ibuprofen');
    press('Evening');
    press('Only when I need it');
    expect(pressed('Evening')).toBe('false');
    expect(screen.queryByRole('button', { name: /Not every day/ })).toBeNull();
    expect(screen.getByTestId('med-when-hint')).toHaveTextContent('never asked about on Today');
    expect(screen.queryByText(/PRN/)).toBeNull();
    expect(await save()).toMatchObject({ times_of_day: [], schedule_kind: 'as_needed', schedule_days: [] });
  });

  it('picking a time lets go of "Only when I need it"', async () => {
    render();
    await openAdd('Ibuprofen');
    press('Only when I need it');
    press('Morning');
    expect(pressed('Only when I need it')).toBe('false');
    expect(await save()).toMatchObject({ times_of_day: ['morning'], schedule_kind: 'daily' });
  });

  it('"Not every day" opens the weekdays; some picked is some days, in week order', async () => {
    render();
    await openAdd('Ozempic');
    press('Morning');
    press('Not every day');
    press('Thursday');
    press('Monday');
    expect(await save()).toMatchObject({ times_of_day: ['morning'], schedule_kind: 'some_days', schedule_days: ['mon', 'thu'] });
  });

  it('opened and left with no day picked is still every day, and so is all seven', async () => {
    render();
    await openAdd('Lisinopril');
    press('Not every day');
    expect(await save()).toMatchObject({ schedule_kind: 'daily', schedule_days: [] });
    medsService.save.mockClear();
    await openAdd('Metformin');
    press('Not every day');
    for (const day of ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) press(day);
    expect(await save()).toMatchObject({ schedule_kind: 'daily', schedule_days: [] });
  // Two passes through the dialog: about 6 s alone, past 15 s when the machine is busy.
  }, 45000);

  it('a typed name saves with no time: no search, no pick, and it says where it will show', async () => {
    render();
    await openAdd('Fish oil');
    expect(screen.getByTestId('med-when-hint')).toHaveTextContent('No time picked: it goes with the morning ones.');
    expect(await save()).toMatchObject({ display_name: 'Fish oil', rxcui: null, strength: null, times_of_day: [], schedule_kind: 'daily' });
  });

  it('the strength is whatever she types', async () => {
    render();
    await openAdd('Fish oil');
    fireEvent.change(screen.getByLabelText('Strength'), { target: { value: ' 1000 mg ' } });
    expect((await save()).strength).toBe('1000 mg');
  });

  it('More holds the type and what it is for, and saves them with the rest', async () => {
    render();
    await openAdd('Fish oil');
    press('More');
    fireEvent.mouseDown(await screen.findByLabelText('Type'));
    fireEvent.click(await screen.findByRole('option', { name: 'Supplement' }));
    fireEvent.change(screen.getByLabelText('Add what it’s for'), { target: { value: 'heart' } });
    press('Add');
    expect(await save()).toMatchObject({ med_type: 'supplement', user_indications: ['heart'] });
  });

  it('a reason typed but never added with its own button is saved all the same', async () => {
    render();
    await openAdd('Fish oil');
    press('More');
    fireEvent.change(screen.getByLabelText('Add what it’s for'), { target: { value: ' cholesterol ' } });
    expect((await save()).user_indications).toEqual(['cholesterol']);
  });
});

describe('the name lookup', () => {
  it('suggests names as she types; a pick fills the name, keeps the rxcui and offers its strengths', async () => {
    medsService.search.mockResolvedValue([{ rxcui: '29046', name: 'Lisinopril', score: 100 }]);
    medsService.getDetails.mockResolvedValue({ ingredient: { name: 'lisinopril' }, strengths: [{ rxcui: 's10', name: '10 MG' }], suggested: ['hypertension'] });
    render();
    const name = await openAdd('lisin');
    const list = await screen.findByRole('list', { name: 'Suggestions' }, { timeout: 2000 });
    expect(medsService.search).toHaveBeenCalledWith('lisin');
    fireEvent.click(within(list).getByText('Lisinopril'));
    await waitFor(() => expect(name).toHaveValue('Lisinopril'));
    const strength = screen.getByLabelText('Strength');
    fireEvent.mouseDown(strength);
    fireEvent.click(await screen.findByRole('option', { name: '10 mg' }));
    // A suggested use is offered under More; it is not saved unseen.
    expect(await save()).toMatchObject({
      display_name: 'Lisinopril', rxcui: '29046', ingredient_name: 'lisinopril', strength: '10 mg',
      suggested_indications: ['hypertension'], user_indications: [],
    });
  });

  it('a suggested use is kept only when she taps it', async () => {
    medsService.search.mockResolvedValue([{ rxcui: '29046', name: 'Lisinopril', score: 100 }]);
    medsService.getDetails.mockResolvedValue({ strengths: [], suggested: ['hypertension'] });
    render();
    await openAdd('lisin');
    fireEvent.click(await screen.findByText('Lisinopril', {}, { timeout: 2000 }));
    await waitFor(() => expect(medsService.getDetails).toHaveBeenCalled());
    press('More');
    fireEvent.click(await screen.findByRole('button', { name: 'hypertension' }));
    expect((await save()).user_indications).toEqual(['hypertension']);
  });

  it('a lookup that is down says so kindly, and the typed name still saves', async () => {
    medsService.search.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    render();
    await openAdd('Magnesium');
    expect(await screen.findByText(/I can.t look names up right now/, {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.queryByText('Network Error')).toBeNull();
    expect(await save()).toMatchObject({ display_name: 'Magnesium' });
  });

  it('there is no separate search panel on the page', async () => {
    render();
    await screen.findByText('No medications yet');
    expect(screen.queryByLabelText(/Medication name/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Search$/i })).toBeNull();
  });
});

describe('editing', () => {
  it('opens the same dialog filled in, and keeps what More holds without opening it', async () => {
    medsService.list.mockResolvedValue([{ ...MED, med_type: 'otc' }]);
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Lisinopril' }));
    expect(await nameBox()).toHaveValue('Lisinopril');
    expect(screen.getByLabelText('Strength')).toHaveValue('10 mg');
    expect(pressed('Afternoon')).toBe('true');
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'false');
    press('Evening');
    expect(await save(medsService.update)).toMatchObject({ med_type: 'otc', strength: '10 mg', times_of_day: ['afternoon', 'evening'], user_indications: ['blood pressure'], schedule_kind: 'daily' });
  });

  it('one taken on some days opens with its days showing', async () => {
    medsService.list.mockResolvedValue([{ ...MED, times_of_day: ['morning'], schedule_kind: 'some_days', schedule_days: ['mon'] }]);
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Lisinopril' }));
    await nameBox();
    expect(pressed('Monday')).toBe('true');
    expect(pressed('Tuesday')).toBe('false');
    // Closed, the button still says which days.
    press('Not every day');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Monday' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Not every day: Mon' })).toBeInTheDocument();
    expect(await save(medsService.update)).toMatchObject({ schedule_kind: 'some_days', schedule_days: ['mon'] });
  });

  it('one taken only when needed opens that way', async () => {
    medsService.list.mockResolvedValue([{ ...MED, times_of_day: [], schedule_kind: 'as_needed' }]);
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Lisinopril' }));
    await nameBox();
    expect(pressed('Only when I need it')).toBe('true');
  });
});

describe('saves are guarded and say when they fail (B15)', () => {
  it('Save is off with no name, and while one is in flight', async () => {
    const pending = deferred();
    medsService.save.mockReturnValue(pending.promise);
    render();
    await openAdd();
    expect(screen.getByRole('button', { name: /^Save$/ })).toBeDisabled();
    fireEvent.change(await nameBox(), { target: { value: 'Vitamin D' } });
    const button = screen.getByRole('button', { name: /^Save$/ });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(medsService.save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Saving/ })).toBeDisabled();
    await act(async () => { pending.resolve({ id: 'd1', display_name: 'Vitamin D', times_of_day: [] }); });
  });

  it('a failed save shows friendly words and never the raw server text', async () => {
    medsService.save.mockRejectedValue({ graphQLErrors: [{ message: 'E11000 duplicate key error collection: medications' }] });
    render();
    await openAdd('Vitamin D');
    press(/^Save$/);
    expect(await screen.findByText('Couldn’t save that medication. Try again.')).toBeInTheDocument();
    expect(screen.queryByText(/E11000/)).toBeNull();
  });

  it("the last medicine's times don't carry into the next one", async () => {
    render();
    await openAdd('Vitamin D');
    press('Morning');
    press('Not every day');
    press('Monday');
    press(/^Save$/);
    await waitFor(() => expect(medsService.save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openAdd('Fish oil');
    press(/^Save$/);
    await waitFor(() => expect(medsService.save).toHaveBeenCalledTimes(2));
    expect(medsService.save.mock.calls[1][0]).toMatchObject({ display_name: 'Fish oil', times_of_day: [], schedule_kind: 'daily', schedule_days: [] });
  }, 30000);
});

describe('drug names read like a person wrote them', () => {
  it('tidies the database form', async () => {
    const { tidyDrugName } = await import('../../utils/medExport.js');
    expect(tidyDrugName('Lisinopril 10 MG Oral Tablet')).toBe('Lisinopril 10 mg tablet');
    expect(tidyDrugName('Metformin 500 MG Extended Release Oral Tablet')).toBe('Metformin 500 mg extended release tablet');
    expect(tidyDrugName('Vitamin D')).toBe('Vitamin D');
  });
});

// A slow lookup used to land on whatever was open by then, and saving wrote
// one medication's drug details onto another.
describe('the drug details saved are this medication’s own', () => {
  const METFORMIN = { id: 'm2', display_name: 'Metformin', med_type: 'rx', strength: null, rxcui: '6809', ingredient_name: 'metformin', suggested_indications: ['diabetes'], times_of_day: ['morning'], user_indications: [] };
  const LISINOPRIL = { ...MED, ingredient_name: 'lisinopril', suggested_indications: ['hypertension'] };
  const open = async (name) => fireEvent.click(await screen.findByRole('button', { name: `Edit ${name}` }));
  const press = async (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  const typeName = (value) => fireEvent.change(screen.getByLabelText('What’s it called?'), { target: { value } });
  const sent = () => medsService.update.mock.calls.at(-1);

  it('a lookup that answers after another one was opened is dropped', async () => {
    medsService.list.mockResolvedValue([LISINOPRIL, METFORMIN]);
    let answer;
    medsService.getDetails.mockImplementation((code) => (code === '29046' ? new Promise((resolve) => { answer = resolve; }) : Promise.reject(new Error('down'))));
    render();
    await open('Lisinopril');
    await press('Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await open('Metformin');
    await act(async () => { answer({ ingredient: { name: 'lisinopril' }, strengths: [], suggested: ['hypertension'] }); });
    await press('Save');
    expect(sent()).toEqual(['m2', expect.objectContaining({ rxcui: '6809', ingredient_name: 'metformin', suggested_indications: ['diabetes'] })]);
  });

  it('a pick whose details come late does not close the edit opened since', async () => {
    medsService.list.mockResolvedValue([METFORMIN]);
    medsService.search.mockResolvedValue([{ rxcui: '29046', name: 'Lisinopril' }]);
    let answer;
    medsService.getDetails.mockImplementation((code) => (code === '29046' ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve(null)));
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
    typeName('lisin');
    fireEvent.click(await screen.findByRole('listitem'));
    await press('Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await open('Metformin');
    await act(async () => { answer({ ingredient: { name: 'lisinopril' }, strengths: [], suggested: [] }); });
    expect(screen.getByRole('dialog')).toHaveTextContent('Edit medication');
    await press('Save');
    expect(sent()[1]).toMatchObject({ rxcui: '6809', ingredient_name: 'metformin' });
  });

  it('a different name is a different drug: the old code and details are not kept', async () => {
    medsService.list.mockResolvedValue([LISINOPRIL]);
    medsService.getDetails.mockResolvedValue({ ingredient: { name: 'lisinopril' }, strengths: [], suggested: ['hypertension'] });
    render();
    await open('Lisinopril');
    typeName('Losartan');
    await press('Save');
    expect(sent()[1]).toMatchObject({ display_name: 'Losartan', rxcui: null, ingredient_name: null, suggested_indications: [] });
  });

  it('typed back, or only spelled differently, it is still the same one', async () => {
    medsService.list.mockResolvedValue([LISINOPRIL]);
    render();
    await open('Lisinopril');
    typeName('Losartan');
    typeName('lisinopril ');
    await press('Save');
    expect(sent()[1]).toMatchObject({ rxcui: '29046', ingredient_name: 'lisinopril' });
  });

  it('a new one renamed after the pick does not carry the pick’s code', async () => {
    medsService.search.mockResolvedValue([{ rxcui: '29046', name: 'Lisinopril' }]);
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
    typeName('lisin');
    fireEvent.click(await screen.findByRole('listitem'));
    typeName('Fish oil');
    await press('Save');
    expect(medsService.save).toHaveBeenCalledWith(expect.objectContaining({ display_name: 'Fish oil', rxcui: null }));
  });
});
