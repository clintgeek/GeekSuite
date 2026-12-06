import { describe, it, expect } from 'vitest';
import { ageLabel, matchPerson, noteFor, othersIn, planFor, rowsFrom } from '../../utils/meetingNow';
import { buildMeeting, meetingPath, meetingTag } from '../../utils/oneOnOne';

const ROOT = 'fd/1on1';
const me = { name: 'Chef', email: 'me@example.com', me: true };
const alex = { name: 'Alex Smith', email: 'alex.smith@example.com', me: false };
const sam = { name: 'Sam Lee', email: 'sam@example.com', me: false };
const people = [{ slug: 'alex' }, { slug: 'jordan-reyes' }, { slug: 'pat-a' }, { slug: 'pat-b' }];

const meeting = (extra = {}) => ({
  id: 'e1', title: 'Platform weekly', start: '2026-12-07T15:00:00.000Z', end: '2026-12-07T15:30:00.000Z',
  response: 'accepted', attendees: [me, alex, sam], attendeeCount: 3, organizer: alex, ...extra,
});

describe('meetingNow — who else is there', () => {
  it('leaves the owner out, and counts an organiser the list forgot', () => {
    expect(othersIn(meeting()).map((p) => p.name)).toEqual(['Alex Smith', 'Sam Lee']);
    expect(othersIn(meeting({ attendees: [me], organizer: sam })).map((p) => p.name)).toEqual(['Sam Lee']);
    expect(othersIn(meeting({ attendees: [me, sam], organizer: { ...me, me: false } })).map((p) => p.name)).toEqual(['Sam Lee']);
  });
});

describe('meetingNow — a 1:1 however the calendar lists it', () => {
  const plan = (m) => planFor(meeting({ title: 'Catch up', ...m }), people, ROOT).kind;
  it('the owner organises and is not in the list', () => {
    expect(plan({ attendees: [alex], organizer: me, attendeeCount: 1 })).toBe('oneOnOne');
  });
  it('the other person organises and is not in the list', () => {
    expect(plan({ attendees: [me], organizer: alex, attendeeCount: 1 })).toBe('oneOnOne');
  });
  it('the same person listed twice, in different case, is one person', () => {
    expect(plan({ attendees: [me, alex, { ...alex, email: 'ALEX.SMITH@example.com' }], organizer: alex, attendeeCount: 2 })).toBe('oneOnOne');
  });
  it('a third person makes it a meeting', () => {
    expect(plan({ attendees: [me, alex], organizer: sam, attendeeCount: 2 })).toBe('meeting');
  });
});

describe('meetingNow — which person', () => {
  it('matches the full name, then the first name, then a first name only one person has', () => {
    expect(matchPerson({ name: 'Jordan Reyes' }, people)).toBe('jordan-reyes');
    expect(matchPerson(alex, people)).toBe('alex');
    expect(matchPerson({ name: 'Jordan' }, people)).toBe('jordan-reyes');
    expect(matchPerson({ name: 'Pat' }, people)).toBeNull(); // two Pats: do not guess
    expect(matchPerson(sam, people)).toBeNull();
  });

  it('reads the address when there is no name', () => {
    expect(matchPerson({ name: '', email: 'jordan.reyes@example.com' }, people)).toBe('jordan-reyes');
    expect(matchPerson({ name: 'alex.smith@example.com', email: 'alex.smith@example.com' }, people)).toBe('alex');
  });
});

describe('meetingNow — what the note is', () => {
  it('two people, one of them known: that person\'s 1:1', () => {
    const plan = planFor(meeting({ title: 'Catch up', attendees: [me, alex], attendeeCount: 2 }), people, ROOT);
    expect(plan).toEqual({ kind: 'oneOnOne', tag: 'fd/1on1/alex', path: '/notes/new?type=handwritten&oneOnOne=alex', who: 'Alex' });
  });

  it('two people, not known, called a 1:1: a 1:1 with a new person by first name', () => {
    for (const title of ['Sam / Chef 1:1', 'Sam 1on1', '1-1 Sam', 'One on one']) {
      const plan = planFor(meeting({ title, attendees: [me, sam], attendeeCount: 2, organizer: me }), people, ROOT);
      expect(plan.kind, title).toBe('oneOnOne');
      expect(plan.tag).toBe('fd/1on1/sam');
    }
  });

  it('two people, not known, not called a 1:1: a meeting', () => {
    const plan = planFor(meeting({ title: 'Vendor call 11:15', attendees: [me, sam], attendeeCount: 2, organizer: me }), people, ROOT);
    expect(plan.kind).toBe('meeting');
  });

  it('more than two, or a list that was cut short: a meeting under its own tag', () => {
    expect(planFor(meeting(), people, ROOT)).toEqual({
      kind: 'meeting', tag: 'meeting/platform-weekly', who: null,
      path: '/notes/new?type=handwritten&meeting=1&for=Platform%20weekly',
    });
    expect(planFor(meeting({ attendees: [me, alex], attendeeCount: 40 }), people, ROOT).kind).toBe('meeting');
  });

  it('no title: a plain meeting page', () => {
    expect(planFor(meeting({ title: '' }), people, ROOT).tag).toBe('meeting');
  });
});

describe('meetingNow — the note already started', () => {
  const day = new Date(2026, 11, 7, 10, 0);
  const at = (d, h) => new Date(2026, 11, d, h).toISOString();
  const plan = { tag: 'meeting/platform-weekly' };

  it('finds today\'s note under the tag, the newest if there are two', () => {
    const notes = [
      { id: 'old', tags: ['meeting/platform-weekly'], createdAt: at(1, 10) },
      { id: 'am', tags: ['meeting/platform-weekly'], createdAt: at(7, 9) },
      { id: 'pm', tags: ['meeting/platform-weekly', 'x'], createdAt: at(7, 14) },
      { id: 'other', tags: ['meeting/staff'], createdAt: at(7, 15) },
    ];
    expect(noteFor(plan, notes, day).id).toBe('pm');
  });

  it('last week\'s note is not today\'s', () => {
    expect(noteFor(plan, [{ id: 'old', tags: ['meeting/platform-weekly'], createdAt: at(1, 10) }], day)).toBeNull();
  });

  it('a plain `meeting` note is not this meeting\'s', () => {
    expect(noteFor(plan, [{ id: 'plain', tags: ['meeting'], createdAt: at(7, 9) }], day)).toBeNull();
  });
});

describe('meetingNow — which lines', () => {
  const at = new Date(2026, 11, 7, 10, 0);
  const m = (id, h, extra = {}) => ({ id, title: id, start: new Date(2026, 11, 7, h).toISOString(), end: new Date(2026, 11, 7, h + 1).toISOString(), response: 'accepted', ...extra });

  it('what is on, then what is next today; a declined one is left out', () => {
    const rows = rowsFrom({ now: [m('a', 10)], recent: [m('z', 9)], next: [m('b', 11, { response: 'declined' }), m('c', 12)] }, at);
    expect(rows.map((r) => [r.meeting.id, r.when])).toEqual([['a', 'now'], ['c', 'next']]);
  });

  it('nothing on: the one that just ended is offered first', () => {
    const rows = rowsFrom({ now: [], recent: [m('z', 9), m('y', 8)], next: [m('c', 12)] }, at);
    expect(rows.map((r) => [r.meeting.id, r.when])).toEqual([['z', 'ended'], ['c', 'next']]);
  });

  it('tomorrow\'s meeting is not a line today, and there are never more than three', () => {
    const tomorrow = { id: 't', title: 't', start: new Date(2026, 11, 8, 9).toISOString(), end: new Date(2026, 11, 8, 10).toISOString() };
    expect(rowsFrom({ now: [], recent: [], next: [tomorrow] }, at)).toEqual([]);
    expect(rowsFrom({ now: [m('a', 10), m('b', 10)], recent: [], next: [m('c', 11), m('d', 12)] }, at)).toHaveLength(3);
  });

  it('no answer, no lines', () => {
    expect(rowsFrom(null, at)).toEqual([]);
  });
});

describe('meetingNow — a named meeting page', () => {
  it('is titled for the meeting and tagged under meeting', () => {
    const now = new Date(2026, 11, 7, 10, 0);
    expect(buildMeeting('1', now, 'Platform  weekly')).toEqual({ title: '2026-12-07 Platform weekly', tags: ['meeting/platform-weekly'], sheet: 'meeting' });
    expect(buildMeeting('1', now)).toEqual({ title: '2026-12-07 Meeting', tags: ['meeting'], sheet: 'meeting' });
    expect(buildMeeting('1', now, null).tags).toEqual(['meeting']);
  });

  it('a slash or an emoji in the name cannot make a second tag level', () => {
    expect(meetingTag('Eng / Product sync 🚀')).toBe('meeting/eng-product-sync');
    expect(meetingPath('A & B?')).toBe('/notes/new?type=handwritten&meeting=1&for=A%20%26%20B%3F');
  });
});

describe('meetingNow — how old the calendar is', () => {
  it('minutes, hours, days', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    expect(ageLabel('2026-12-07T11:40:00Z', now)).toBe('20 minutes');
    expect(ageLabel('2026-12-07T07:00:00Z', now)).toBe('5 hours');
    expect(ageLabel('2026-12-04T12:00:00Z', now)).toBe('3 days');
  });
});
