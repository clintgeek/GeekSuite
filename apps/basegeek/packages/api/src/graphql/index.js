import { mergeTypeDefs, mergeResolvers } from '@graphql-tools/merge';
import { GraphQLScalarType, Kind } from 'graphql';

// Shared
import { sharedTypeDefs } from './shared/typeDefs.js';

// Per-app schemas
import { typeDefs as noteTypeDefs } from './notegeek/typeDefs.js';
import { resolvers as noteResolvers } from './notegeek/resolvers.js';

import { typeDefs as todoTypeDefs } from './todogeek/typeDefs.js';
import { resolvers as todoResolvers } from './todogeek/resolvers.js';

import { typeDefs as basegeekTypeDefs } from './basegeek/typeDefs.js';
import { resolvers as basegeekResolvers } from './basegeek/resolvers.js';

import { typeDefs as flockTypeDefs } from './flockgeek/typeDefs.js';
import { resolvers as flockResolvers } from './flockgeek/resolvers.js';

import { typeDefs as fitnessTypeDefs } from './fitnessgeek/typeDefs.js';
import { resolvers as fitnessResolvers } from './fitnessgeek/resolvers.js';

import { typeDefs as bookTypeDefs } from './bookgeek/typeDefs.js';
import { resolvers as bookResolvers } from './bookgeek/resolvers.js';

import { typeDefs as gameTypeDefs } from './gamegeek/typeDefs.js';
import { resolvers as gameResolvers } from './gamegeek/resolvers.js';

import { typeDefs as thingTypeDefs } from './thinggeek/typeDefs.js';
import { resolvers as thingResolvers } from './thinggeek/resolvers.js';
import { typeDefs as atticTypeDefs } from './thinggeek/attic/typeDefs.js';
import { resolvers as atticResolvers } from './thinggeek/attic/resolvers.js';

import { typeDefs as newsTypeDefs } from './newsgeek/typeDefs.js';
import { resolvers as newsResolvers } from './newsgeek/resolvers.js';

import { typeDefs as glanceTypeDefs } from './glance/typeDefs.js';
import { resolvers as glanceResolvers } from './glance/resolvers.js';

import { typeDefs as suiteTagsTypeDefs } from './suitetags/typeDefs.js';
import { resolvers as suiteTagsResolvers } from './suitetags/resolvers.js';

import { typeDefs as calendarTypeDefs } from './calendar/typeDefs.js';
import { resolvers as calendarResolvers } from './calendar/resolvers.js';

// Scalar resolver for the shared `Date` type
const dateScalarResolver = {
  Date: new GraphQLScalarType({
    name: 'Date',
    description: 'ISO-8601 Date/DateTime scalar',
    parseValue: (value) => {
      if (value == null) return null;
      const d = new Date(value);
      if (isNaN(d.getTime())) throw new Error(`Date scalar: invalid value "${value}"`);
      return d;
    },
    serialize: (value) => {
      if (value == null) return null;
      if (value instanceof Date) {
        if (isNaN(value.getTime())) return null;
        return value.toISOString();
      }
      const d = new Date(value);
      if (isNaN(d.getTime())) return null;
      return d.toISOString();
    },
    parseLiteral: (ast) => {
      if (ast.kind === Kind.INT) return new Date(parseInt(ast.value, 10));
      if (ast.kind === Kind.STRING) {
        const d = new Date(ast.value);
        if (isNaN(d.getTime())) return null;
        return d;
      }
      return null;
    },
  }),
  JSON: new GraphQLScalarType({
    name: 'JSON',
    description: 'JSON scalar type',
    serialize: (value) => value,
    parseValue: (value) => value,
    parseLiteral: (ast) => {
      if (ast.kind === Kind.STRING) return JSON.parse(ast.value);
      if (ast.kind === Kind.OBJECT) {
        throw new Error('Variables must be used for JSON object parsing in this implementation');
      }
      return null;
    },
  }),
};

export const typeDefs = mergeTypeDefs([
  sharedTypeDefs,
  basegeekTypeDefs,
  noteTypeDefs,
  todoTypeDefs,
  flockTypeDefs,
  fitnessTypeDefs,
  bookTypeDefs,
  gameTypeDefs,
  thingTypeDefs,
  atticTypeDefs,
  newsTypeDefs,
  glanceTypeDefs,
  suiteTagsTypeDefs,
  calendarTypeDefs,
]);

export const resolvers = mergeResolvers([
  dateScalarResolver,
  basegeekResolvers,
  noteResolvers,
  todoResolvers,
  flockResolvers,
  fitnessResolvers,
  bookResolvers,
  gameResolvers,
  thingResolvers,
  atticResolvers,
  newsResolvers,
  glanceResolvers,
  suiteTagsResolvers,
  calendarResolvers,
]);
