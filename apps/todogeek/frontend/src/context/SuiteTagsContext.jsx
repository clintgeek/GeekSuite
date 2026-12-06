/**
 * SuiteTagsContext — tags beyond TodoGeek's own (2026-12-05).
 *
 * Two reads from the gateway's suite tag queries (`graphql/suitetags`):
 *   - `suiteTags`: every tag used in NoteGeek, TodoGeek or ThingGeek, so a
 *     tag made in a note is offered when a task is written;
 *   - `also`: with a tag filter on, the notes and things under that tag —
 *     the "Also tagged" line.
 *
 * Both are extras. A failed or slow read (the server down, a plane) leaves
 * them empty and says nothing: the task list does not depend on either.
 * Without the provider (a test that mounts one page) the defaults are the
 * same empty answer.
 */
import { createContext, useContext, useMemo } from 'react';
import { useQuery } from '@apollo/client';
import { normalizeTag } from '@geeksuite/tags';
import { usePen } from './PenContext';
import { SUITE_TAGS, TAGGED_ACROSS } from '../graphql/suiteTagQueries';
import { tagCounts } from '../utils/penViews';
import { mergeTags } from '../utils/tagComplete';

const NONE = Object.freeze([]);
const EMPTY = Object.freeze({ suiteTags: NONE, also: NONE, alsoTag: '' });
const SuiteTagsContext = createContext(EMPTY);

/** The apps the "Also tagged" line reads. Tasks are already on the page. */
export const ALSO_APPS = ['notegeek', 'thinggeek'];

export const useSuiteTagData = () => useContext(SuiteTagsContext);

export function SuiteTagsProvider({ children }) {
  const { tagFilter } = usePen();
  const tag = tagFilter ? normalizeTag(String(tagFilter)) : '';
  const all = useQuery(SUITE_TAGS, { fetchPolicy: 'cache-and-network', errorPolicy: 'ignore' });
  const across = useQuery(TAGGED_ACROSS, {
    variables: { tag, apps: ALSO_APPS },
    skip: !tag,
    fetchPolicy: 'cache-and-network',
    errorPolicy: 'ignore',
  });
  const suiteTags = all.data?.suiteTags;
  const also = tag ? across.data?.taggedAcross : null;
  const value = useMemo(() => ({
    suiteTags: (suiteTags || NONE).map((row) => row.tag),
    also: also || NONE,
    // The tag `also` was read for: a line for one tag is never shown under another.
    alsoTag: also ? tag : '',
  }), [suiteTags, also, tag]);
  return <SuiteTagsContext.Provider value={value}>{children}</SuiteTagsContext.Provider>;
}

/**
 * The tags to offer when writing: this list's own, most used first, then
 * the rest of the suite's (a tag from a note or a thing).
 */
export function useTagOptions() {
  const { corpus } = usePen();
  const { suiteTags } = useSuiteTagData();
  return useMemo(() => mergeTags(tagCounts(corpus), suiteTags), [corpus, suiteTags]);
}
