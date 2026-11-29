/**
 * Today's manual order (DOCS/SORTING_RULES.md § "Manual order (Today)"):
 * the dragged arrangement is kept exactly; a task not in it slots in where
 * the normal rule would put it; done/deleted ids are ignored; a task that
 * moved between the two sections is placed like a new one.
 *
 * Since 2026-11-29 the page has ONE list (`todaySections` returns `anytime`
 * always empty), but `manualSections` is unchanged and still takes two
 * sections. The two-section tests build both by hand (`split`), the way the
 * page used to; "what the page passes now" at the end goes through
 * `todaySections`.
 */
import { describe, it, expect } from 'vitest';
import { manualSections, moveIdBy, orderForSave, orderKeys, reorderSubset } from '../../utils/manualOrder';
import { compareWithinDay, todaySections } from '../../utils/penViews';

const now = new Date(2026, 9, 29, 10, 0);
const today = '2026-10-29T00:00:00.000Z';
const t = (id, over = {}) => ({ id, content: id, status: 'pending', dueDate: today, createdAt: '2026-10-01T00:00:00.000Z', ...over });

// Normal rule: important, then timed, then oldest first.
const I = t('imp', { priority: 1 });
const T = t('timed', { dueDate: new Date(2026, 9, 29, 9).toISOString(), createdAt: '2026-10-03T00:00:00.000Z' });
const O = t('old');
const N = t('new', { createdAt: '2026-10-02T00:00:00.000Z' });
const A1 = t('a1', { dueDate: null, priority: 1 });
const A2 = t('a2', { dueDate: null });

const ids = (list) => list.map((x) => x.id);
// Two sections by hand: dated today | no date, each in the normal rule's order.
const split = (tasks) => {
  const open = tasks.filter((x) => x.status === 'pending');
  return {
    today: open.filter((x) => x.dueDate === today || String(x.dueDate).startsWith('2026-10-29T')).sort(compareWithinDay),
    anytime: open.filter((x) => x.dueDate == null).sort(compareWithinDay),
  };
};
const apply = (tasks, saved) => {
  const m = manualSections(split(tasks), saved, compareWithinDay);
  return { today: ids(m.today), anytime: ids(m.anytime) };
};

describe('manualSections', () => {
  it('no saved order is the auto order', () => {
    expect(apply([N, O, I, T, A2, A1], [])).toEqual({ today: ['imp', 'timed', 'old', 'new'], anytime: ['a1', 'a2'] });
    expect(apply([N, I], undefined)).toEqual({ today: ['imp', 'new'], anytime: [] });
  });

  it('a saved order is kept exactly, in both sections', () => {
    expect(apply([I, T, O, N, A1, A2], ['new', 'old', 'imp', 'timed', 'a2', 'a1']))
      .toEqual({ today: ['new', 'old', 'imp', 'timed'], anytime: ['a2', 'a1'] });
  });

  it('a new task goes before the first saved task the rule puts after it', () => {
    // Saved: old, new, imp. The timed one is new: the first saved task the rule
    // puts after it is old (index 0), so it goes on top.
    expect(apply([I, T, O, N], ['old', 'new', 'imp'])).toEqual({ today: ['timed', 'old', 'new', 'imp'], anytime: [] });
    // Saved: imp, new. Old is new to the order: new comes after old by the rule → before new.
    expect(apply([I, O, N], ['imp', 'new'])).toEqual({ today: ['imp', 'old', 'new'], anytime: [] });
  });

  it('a new task the rule puts after every saved task goes at the end', () => {
    expect(apply([I, T, N], ['timed', 'imp'])).toEqual({ today: ['timed', 'imp', 'new'], anytime: [] });
  });

  it('several new tasks before the same saved task keep their auto order', () => {
    expect(apply([I, T, O, N], ['new'])).toEqual({ today: ['imp', 'timed', 'old', 'new'], anytime: [] });
  });

  it('a new task by time: a timed task slots by its clock time among the saved ones', () => {
    const nine = t('nine', { dueDate: new Date(2026, 9, 29, 9).toISOString() });
    const three = t('three', { dueDate: new Date(2026, 9, 29, 15).toISOString() });
    const noon = t('noon', { dueDate: new Date(2026, 9, 29, 12).toISOString() });
    expect(apply([nine, three, noon], ['three', 'nine'])).toEqual({ today: ['noon', 'three', 'nine'], anytime: [] });
    expect(apply([nine, three, noon], ['nine', 'three'])).toEqual({ today: ['nine', 'noon', 'three'], anytime: [] });
  });

  it('ignores saved ids that are done, deleted or on another day', () => {
    const done = t('done', { status: 'completed', completedAt: now.toISOString() });
    const tomorrow = t('tomorrow', { dueDate: '2026-10-30T00:00:00.000Z' });
    expect(apply([I, N, done, tomorrow], ['gone', 'new', 'done', 'tomorrow', 'imp']))
      .toEqual({ today: ['new', 'imp'], anytime: [] });
  });

  it('a task moved from Anytime to Today is placed by the rule, not left at its old spot', () => {
    // Saved when a1 was in Anytime: [new, old | a2, a1]. a1 now has a date
    // today and is important — the rule puts it on top of Today.
    const moved = t('a1', { priority: 1 });
    expect(apply([N, O, A2, moved], ['new', 'old', 'a2', 'a1'])).toEqual({ today: ['a1', 'new', 'old'], anytime: ['a2'] });
  });

  it('a task moved from Today to Anytime is placed by the rule there', () => {
    // Saved: [old, new, imp | a2]. imp lost its date: an Anytime task now, still important.
    const moved = t('imp', { priority: 1, dueDate: null });
    expect(apply([N, moved, O, A2], ['old', 'new', 'imp', 'a2'])).toEqual({ today: ['old', 'new'], anytime: ['imp', 'a2'] });
  });

  it('when two readings explain a move equally well, both tasks are placed by the rule', () => {
    // Saved: [new, imp, old | a2], imp now in Anytime. "imp moved" and
    // "old moved" fit equally; neither is trusted. imp goes by the rule in
    // Anytime (top); old goes by the rule in Today (before new).
    const moved = t('imp', { priority: 1, dueDate: null });
    expect(apply([N, moved, O, A2], ['new', 'imp', 'old', 'a2'])).toEqual({ today: ['old', 'new'], anytime: ['imp', 'a2'] });
  });

  it('a task moved from the middle of Anytime to Today is placed by the rule', () => {
    // Saved: [new, old | a2, a1, a3]; a1 (important) now dated today.
    const a3 = t('a3', { dueDate: null });
    const moved = t('a1', { priority: 1 });
    const out = apply([N, O, A2, moved, a3], ['new', 'old', 'a2', 'a1', 'a3']);
    expect(out.today).toEqual(['a1', 'new', 'old']);
    expect(out.anytime).toContain('a2');
    expect(out.anytime).toContain('a3');
  });

  it('a task at the seam keeps its place (nothing tells the blocks apart)', () => {
    // [new, old | a2] with a2 now dated today: it was either the last of
    // Today or the first of Anytime; either way it stays next to where it was.
    const moved = t('a2');
    expect(apply([N, O, moved], ['new', 'old', 'a2'])).toEqual({ today: ['new', 'old', 'a2'], anytime: [] });
  });

  it('a repeat occurrence edited into a real task keeps its virtual id’s place', () => {
    const ms = new Date(2026, 9, 29, 9).getTime();
    const virtualId = `virtual_s1_${ms}`;
    const edited = t('real1', { seriesId: 's1', originalDate: new Date(ms).toISOString() });
    expect(orderKeys(edited)).toEqual(['real1', virtualId]);
    expect(apply([I, edited], [virtualId, 'imp'])).toEqual({ today: ['real1', 'imp'], anytime: [] });
  });

  it('does not change the input arrays', () => {
    const s = split([I, N]);
    const before = ids(s.today);
    manualSections(s, ['new', 'imp']);
    expect(ids(s.today)).toEqual(before);
  });
});

describe('what the page passes now: one list (2026-11-29)', () => {
  const page = (tasks, saved) => {
    const s = todaySections(tasks, now);
    const m = manualSections(s, saved);
    return { today: ids(m.today), anytime: ids(m.anytime) };
  };

  it('with no saved order, dated and undated tasks are one list in the normal rule’s order', () => {
    // a1 is undated and important: it sorts with imp (same created, then by id), above the rest.
    expect(page([N, O, I, T, A2, A1], [])).toEqual({ today: ['a1', 'imp', 'timed', 'a2', 'old', 'new'], anytime: [] });
  });

  it('a saved order runs across dated and undated tasks alike', () => {
    expect(page([N, O, I, A2], ['a2', 'new', 'imp', 'old'])).toEqual({ today: ['a2', 'new', 'imp', 'old'], anytime: [] });
  });

  it('an order saved as Today-then-Anytime before the change is still kept', () => {
    // Saved when a2 was in its own section, after the dated ones.
    expect(page([I, O, N, A2], ['new', 'old', 'imp', 'a2'])).toEqual({ today: ['new', 'old', 'imp', 'a2'], anytime: [] });
  });

  it('the old Medium and Low sort as no priority at all (created order)', () => {
    const low = t('low', { priority: 3 });
    const medium = t('medium', { priority: 2, createdAt: '2026-10-02T00:00:00.000Z' });
    const plain = t('plain', { createdAt: '2026-10-01T12:00:00.000Z' });
    expect(page([medium, plain, low, I], [])).toEqual({ today: ['imp', 'low', 'plain', 'medium'], anytime: [] });
    // New to a saved order, Medium is placed by created date, not above a plain task.
    expect(page([medium, plain, low], ['plain', 'low'])).toEqual({ today: ['plain', 'low', 'medium'], anytime: [] });
  });
});

describe('orderForSave / reorderSubset / moveIdBy', () => {
  it('saves Today then Anytime', () => {
    expect(orderForSave({ today: [N, I], anytime: [A2] })).toEqual(['new', 'imp', 'a2']);
  });

  it('a filtered drag fills only the filtered tasks’ slots', () => {
    // Full: a b c d e; filter shows b d e; dragged to e b d.
    expect(reorderSubset(['a', 'b', 'c', 'd', 'e'], ['e', 'b', 'd'])).toEqual(['a', 'e', 'c', 'b', 'd']);
    expect(reorderSubset(['a', 'b'], ['b', 'a', 'x'])).toEqual(['b', 'a', 'x']);
  });

  it('moves an id by one, clamped at the ends', () => {
    expect(moveIdBy(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(moveIdBy(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    const ends = ['a', 'b'];
    expect(moveIdBy(ends, 'a', -1)).toBe(ends);
    expect(moveIdBy(ends, 'zzz', 1)).toBe(ends);
  });
});
