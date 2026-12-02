/**
 * circleTask — circled handwriting read as ONE task ("Circle to make a task").
 */
import { describe, it, expect } from 'vitest';
import { circledReading, circleSentKeys, newCircleClientId } from '../../utils/circleTask';
import { lineKey, looseKey, sendTaskRows } from '../../utils/journalLines';

describe('circledReading', () => {
  it('plain words are the task', () => {
    expect(circledReading('call the roofer friday')).toEqual({ text: 'call the roofer friday', entry: null });
  });

  it('a journal or list mark is a bullet, not part of the task, whatever its kind', () => {
    expect(circledReading('• call Bob').text).toBe('call Bob');
    expect(circledReading('[ ] book flights').text).toBe('book flights');
    expect(circledReading('- [ ] book flights').text).toBe('book flights');
    expect(circledReading('○ dentist 2pm').text).toBe('dentist 2pm');
    expect(circledReading('! pay the electrician').text).toBe('pay the electrician');
  });

  it('one circled journal line is remembered as that line', () => {
    expect(circledReading('* call Bob\n').entry).toEqual({ kind: 'task', text: 'call Bob' });
    expect(circledReading('○ dentist 2pm').entry).toEqual({ kind: 'event', text: 'dentist 2pm' });
  });

  it('writing that wrapped onto a second line is still one task', () => {
    const reading = circledReading('* order the long\n  screws for the gate\r\n');
    expect(reading.text).toBe('order the long screws for the gate');
    expect(reading.entry).toBeNull();
  });

  it('the transcriber\'s "not words" lines are dropped; nothing but those is no writing', () => {
    expect(circledReading('[drawing: an arrow]\ncall Bob\n[no writing]').text).toBe('call Bob');
    expect(circledReading('[no writing]')).toEqual({ text: '', entry: null });
    expect(circledReading('   \n')).toEqual({ text: '', entry: null });
    expect(circledReading(null)).toEqual({ text: '', entry: null });
  });

  it('a set count or a quantity keeps its first character (the shared mark table)', () => {
    expect(circledReading('x 3 sets of 10').text).toBe('x 3 sets of 10');
    expect(circledReading('> 5 kg flour').text).toBe('> 5 kg flour');
  });
});

describe('circleSentKeys', () => {
  it('a circled journal line is "Already sent" when the page is read by Send tasks', () => {
    const reading = circledReading('* call Bob about the fence');
    const keys = circleSentKeys(reading, 'call Bob about the fence');
    expect(keys).toContain(lineKey('task', 'call Bob about the fence'));
    const [row] = sendTaskRows('Standup\n* call Bob about the fence', keys);
    expect(row).toMatchObject({ sent: true, on: false });
  });

  it('corrected words still match: as read, and as sent', () => {
    const reading = circledReading('* call Bbo about the fence');
    const keys = circleSentKeys(reading, 'call Bob about the fence');
    expect(keys).toEqual(expect.arrayContaining([looseKey('call Bob about the fence'), looseKey('call Bbo about the fence')]));
    // A later reading of the page gets the name right: not offered as new.
    const [row] = sendTaskRows('* call Bob about the fence', keys);
    expect(row.on).toBe(false);
    expect(row.probablySent).toBe(true);
  });

  it('several lines circled as one task leave only the words as sent', () => {
    const reading = circledReading('order the long\nscrews for the gate');
    expect(circleSentKeys(reading, 'order the long screws for the gate')).toEqual([looseKey('order the long screws for the gate')]);
  });

  it('no words, no keys', () => {
    expect(circleSentKeys(null, ' ?! ')).toEqual([]);
  });

  it('every key fits the gateway (80 characters)', () => {
    const long = 'a very long line of handwriting '.repeat(8);
    for (const key of circleSentKeys(circledReading(`* ${long}`), long)) expect(key.length).toBeLessThanOrEqual(80);
  });
});

describe('newCircleClientId', () => {
  it('is fresh each time, marked as NoteGeek\'s, and fits the gateway (100 characters)', () => {
    const a = newCircleClientId();
    const b = newCircleClientId();
    expect(a).toMatch(/^ng:circle:/);
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(100);
  });
});
