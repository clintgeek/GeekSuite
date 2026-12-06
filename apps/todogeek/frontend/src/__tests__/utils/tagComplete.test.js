import { describe, it, expect } from 'vitest';
import { applyTag, completeTags, mergeTags, tagTokenAt } from '../../utils/tagComplete';

const OPTIONS = ['work', 'house', 'house/roof', 'house/permits', 'geek-suite', 'work/fd', 'houseboat'];

describe('tagTokenAt', () => {
  it('finds the tag being typed at the caret', () => {
    expect(tagTokenAt('call Dana #wo', 13)).toEqual({ start: 10, end: 13, typed: 'wo' });
    expect(tagTokenAt('#', 1)).toEqual({ start: 0, end: 1, typed: '' });
    expect(tagTokenAt('fix (#ho', 8)).toEqual({ start: 5, end: 8, typed: 'ho' });
    expect(tagTokenAt('#house/ro tomorrow', 9)).toEqual({ start: 0, end: 9, typed: 'house/ro' });
  });
  it('is not a tag mid-word, after the tag is finished, or with the caret inside it', () => {
    expect(tagTokenAt('C#', 2)).toBeNull();
    expect(tagTokenAt('a#b', 3)).toBeNull();
    expect(tagTokenAt('call #work ', 11)).toBeNull();
    expect(tagTokenAt('call #work now', 8)).toBeNull();
    expect(tagTokenAt('call Dana', 9)).toBeNull();
  });
});

describe('completeTags', () => {
  it('a bare # offers the top of the list', () => {
    expect(completeTags('', OPTIONS, 3)).toEqual(['work', 'house', 'house/roof']);
  });
  it('tags that start with it first, then tags with a later part that does', () => {
    expect(completeTags('ho', OPTIONS)).toEqual(['house', 'house/roof', 'house/permits', 'houseboat']);
    expect(completeTags('ro', OPTIONS)).toEqual(['house/roof']);
    expect(completeTags('suite', OPTIONS)).toEqual(['geek-suite']);
  });
  it('a tag typed in full is not offered back; the tags inside it are', () => {
    expect(completeTags('house', OPTIONS)).toEqual(['house/roof', 'house/permits', 'houseboat']);
    expect(completeTags('house/', OPTIONS)).toEqual(['house/roof', 'house/permits']);
  });
  it('reads what was typed in the suite spelling too', () => {
    expect(completeTags('GeekS', OPTIONS)).toEqual(['geek-suite']);
    expect(completeTags('WO', OPTIONS)).toEqual(['work', 'work/fd']);
  });
  it('nothing matches, nothing offered; at most `limit`', () => {
    expect(completeTags('zzz', OPTIONS)).toEqual([]);
    expect(completeTags('', OPTIONS)).toHaveLength(5);
  });
});

describe('applyTag', () => {
  it('puts the tag in place of what was typed, a space after, the caret after that', () => {
    expect(applyTag('call Dana #wo', { start: 10, end: 13 }, 'work')).toEqual({ value: 'call Dana #work ', caret: 16 });
    expect(applyTag('#ho tomorrow', { start: 0, end: 3 }, 'house/roof')).toEqual({ value: '#house/roof tomorrow', caret: 12 });
  });
});

describe('mergeTags', () => {
  it('this list first, then the rest of the suite, each once', () => {
    expect(mergeTags(['work', 'house'], ['house', 'recipes', 'work', 'garage'])).toEqual(['work', 'house', 'recipes', 'garage']);
    expect(mergeTags(null, undefined)).toEqual([]);
  });
});
