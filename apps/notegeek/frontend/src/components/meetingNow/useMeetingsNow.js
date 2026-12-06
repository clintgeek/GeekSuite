import { useMemo } from 'react';
import { gql, useQuery } from '@apollo/client';
import { MEETING_TAG, peopleFrom } from '../../utils/oneOnOne';
import { noteFor, planFor, rowsFrom } from '../../utils/meetingNow';
import { useOneOnOneRoot } from '../oneOnOne/useOneOnOne';

/** What is on the calendar around now (basegeek `meetingsNow`; the Mac pushes the calendar). */
const LINE = `
  id
  title
  start
  end
  response
  attendeeCount
  organizer { name email me }
  attendees { name email me }
`;

export const MEETINGS_NOW = gql`
  query MeetingsNow {
    meetingsNow(limit: 4) {
      asOf
      stale
      now { ${LINE} }
      next { ${LINE} }
      recent { ${LINE} }
    }
  }
`;

/** The notes a meeting's note could already be: meeting pages and 1:1s. */
export const MEETING_NOTE_CANDIDATES = gql`
  query MeetingNoteCandidates($meeting: String!, $people: String!) {
    meetingNotes: notes(under: $meeting) { id tags createdAt }
    personNotes: notes(under: $people) { id tags createdAt }
  }
`;

const POLL_MS = 60 * 1000;

/**
 * The meeting lines for Home: each with the note it would open or start.
 * Nothing at all when there is no calendar, no meeting, or the gateway
 * cannot be asked: Home is for capture and must never wait on this.
 */
export function useMeetingsNow() {
  const root = useOneOnOneRoot();
  const { data } = useQuery(MEETINGS_NOW, {
    fetchPolicy: 'cache-and-network',
    errorPolicy: 'ignore',
    pollInterval: POLL_MS,
  });
  const rows = useMemo(() => rowsFrom(data?.meetingsNow), [data]);
  const { data: noteData } = useQuery(MEETING_NOTE_CANDIDATES, {
    variables: { meeting: MEETING_TAG, people: root },
    fetchPolicy: 'cache-and-network',
    errorPolicy: 'ignore',
    skip: rows.length === 0,
  });

  return useMemo(() => {
    const people = peopleFrom(noteData?.personNotes, root);
    const notes = [...(noteData?.meetingNotes || []), ...(noteData?.personNotes || [])];
    return {
      asOf: data?.meetingsNow?.asOf || null,
      stale: Boolean(data?.meetingsNow?.stale),
      rows: rows.map((row) => {
        const plan = planFor(row.meeting, people, root);
        return { ...row, plan, note: noteFor(plan, notes) };
      }),
    };
  }, [data, noteData, rows, root]);
}
