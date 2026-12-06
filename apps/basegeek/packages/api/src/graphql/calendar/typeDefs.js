import { gql } from 'graphql-tag';

// The owner's meetings, as his Mac pushes them (DOCS/CALENDAR_PUSH_SPEC.md).
// Read-only here: the only writer is POST /api/calendar/push, with its own key.
// Named Meeting*, not Calendar*: glance already has `CalendarEvent` and
// `calendarEvents`, which read ICS feeds for StartGeek and are unrelated.
export const typeDefs = gql`
  """Someone in a meeting. me is the signed-in person's own entry."""
  type MeetingPerson {
    name: String!
    email: String
    me: Boolean!
    """accepted | declined | tentative | pending; null when the calendar did not say."""
    status: String
  }

  """One meeting on the signed-in person's calendar."""
  type Meeting {
    id: ID!
    title: String!
    start: Date!
    end: Date!
    """accepted | tentative | unknown. Declined meetings are never sent."""
    response: String!
    """True for an occurrence of a recurring meeting, moved or edited ones included."""
    recurring: Boolean!
    """
    True for an occurrence that was moved or edited on its own. Its id is its
    own and says nothing about the series: group by seriesKey, never by id.
    """
    detached: Boolean!
    """
    Groups a recurring meeting across its occurrences, and survives one being
    moved or edited (the calendar's own series id does not). Null when the
    source did not send one.
    """
    seriesKey: String
    """The slot this occurrence originally had; a moved meeting keeps it."""
    occurrence: Date
    organizer: MeetingPerson
    """At most 50; attendeeCount is the true number."""
    attendees: [MeetingPerson!]!
    attendeeCount: Int!
    joinURL: String
    location: String
  }

  """What is on, what is next, and how fresh the calendar is."""
  type MeetingsNow {
    """When the calendar was last pushed; null when it never has been."""
    asOf: Date
    """
    True when there is no calendar, or the last push is more than 15 minutes
    old: the Mac is asleep or away, and what is listed may be out of date.
    Meetings come from one source, the one that pushed most recently, and
    this is that source's freshness.
    """
    stale: Boolean!
    """The calendar's own time zone (IANA), for showing times as the owner sees them."""
    timeZone: String
    """Meetings in progress at the asked time, earliest start first."""
    now: [Meeting!]!
    """Meetings that have not started, soonest first, at most limit."""
    next: [Meeting!]!
    """Meetings that ended in the last hour, latest first: a note can still be started for one."""
    recent: [Meeting!]!
  }

  extend type Query {
    """
    The signed-in person's meetings around a moment (default: now). All-day
    entries are left out: they are not meetings to take notes in.
    """
    meetingsNow(at: Date, limit: Int = 3): MeetingsNow!
  }
`;
