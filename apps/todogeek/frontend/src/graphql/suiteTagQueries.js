import { gql } from '@apollo/client';

/** Every tag the signed-in user has, across NoteGeek, TodoGeek and ThingGeek. */
export const SUITE_TAGS = gql`
  query SuiteTags {
    suiteTags {
      tag
      total
    }
  }
`;

/** What else carries a tag (or anything beneath it), in the apps named. */
export const TAGGED_ACROSS = gql`
  query TaggedAcross($tag: String!, $apps: [String!]) {
    taggedAcross(tag: $tag, under: true, apps: $apps) {
      app
      id
      title
      snippet
      url
    }
  }
`;
