import { describe, it, expect } from 'vitest';
import { parseTaskInputDetailed } from '../../utils/parseTaskInput';
import { describeParse, toCreateInput } from '../../utils/quickAdd';

process.env.TZ = 'America/Chicago';
const now = new Date(2026, 8, 29, 10, 15);
const parse = (text) => parseTaskInputDetailed(text, { now });
const build = (text) => toCreateInput(parse(text), { today: now });
// What the add box sends (2026-11-29): no date typed means no date.
const buildUndated = (text) => toCreateInput(parse(text), { today: now, undated: true });

describe('toCreateInput', () => {
  it('by default files an undated entry for today, date-only (no phantom 9:00)', () => {
    expect(build('buy milk').input.dueDate).toBe('2026-09-29');
  });

  it('with `undated` (the add box), a task typed without a date has none', () => {
    const { input } = buildUndated('buy milk #home !high');
    expect(input.dueDate).toBeNull();
    expect(input).toMatchObject({ content: 'buy milk', tags: ['home'], priority: 1 });
  });

  it('with `undated`, a note, an event and a repeat typed without a date are still today’s', () => {
    expect(buildUndated('- the plumber was here').input.dueDate).toBe('2026-09-29');
    expect(buildUndated('@standup').input.dueDate).toBe('2026-09-29');
    const repeat = buildUndated('(daily) take vitamins').input;
    expect(repeat.dueDate).toBe('2026-09-29');
    expect(repeat.recurrenceRule).toMatch(/RRULE:FREQ=DAILY/);
  });

  it('with `undated`, a typed date is sent as before', () => {
    expect(buildUndated('call Dana tomorrow').input.dueDate).toBe('2026-09-30');
  });

  it('sends a date without a time as date-only, and a typed time as the instant', () => {
    expect(build('call Dana tomorrow').input.dueDate).toBe('2026-09-30');
    const timed = build('call Dana tomorrow 2pm').input.dueDate;
    expect(timed).toBeInstanceOf(Date);
    expect([timed.getDate(), timed.getHours()]).toEqual([30, 14]);
  });

  it('turns ~blocked into a #blocked tag, keeping the reason in the note', () => {
    const { input } = build('Ship the invoice #work ~blocked waiting on legal');
    expect(input.tags).toEqual(['work', 'blocked']);
    expect(input.note).toBe('Blocked: waiting on legal');
    expect(input).not.toHaveProperty('blocked');
    expect(input).not.toHaveProperty('blockedReason');
  });

  it('does not add #blocked twice', () => {
    expect(build('Ship it #blocked ~blocked').input.tags).toEqual(['blocked']);
  });

  it('keeps $^ out of the task and hands it to NoteGeek', () => {
    const { input, noteGeekNote } = build('Write blog $^Draft ideas here');
    expect(input.note).toBeUndefined();
    expect(noteGeekNote).toBe('Draft ideas here');
  });

  it('adds nothing when no words are left', () => {
    expect(build('#work !high').input).toBeNull();
  });
});

describe('describeParse — what a screen reader hears', () => {
  it('says every part it understood', () => {
    expect(describeParse(parse('call Dana tomorrow 2pm #work !high'), now))
      .toBe('Task: call Dana. Due tomorrow at 2 pm. Important. Tagged work.');
  });
  it('says "no date" when a task was typed without one', () => {
    expect(describeParse(parse('buy milk'), now)).toBe('Task: buy milk. No date.');
  });
  it('says "due today" for a note or a repeat typed without a date', () => {
    expect(describeParse(parse('- the plumber was here'), now)).toBe('Task: the plumber was here. Marked as a note. Due today.');
    expect(describeParse(parse('(daily) take vitamins'), now)).toBe('Task: take vitamins. Due today. Repeats every day.');
  });
  it('a leading ! is the Important flag, not a kind; !medium and !low say nothing', () => {
    expect(describeParse(parse('!call the bank'), now)).toBe('Task: call the bank. No date. Important.');
    expect(describeParse(parse('?call the bank'), now)).toBe('Task: ?call the bank. No date.');
    expect(describeParse(parse('call the bank !low'), now)).toBe('Task: call the bank. No date.');
  });
  it('names the kind and the parked tag', () => {
    expect(describeParse(parse('@standup ~blocked'), now)).toBe('Task: standup. Marked as an event. Due today. Tagged blocked.');
  });
  it('explains the box when empty', () => {
    expect(describeParse(null, now)).toBe('Type a task and press Enter.');
  });
});
