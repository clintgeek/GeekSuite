/**
 * Reminders over the gateway: the seven switches (`setFitnessReminders`, never
 * the general settings write) and this device's push subscription.
 *
 * `pushVapidKey` is TodoGeek's field on the same gateway: one key pair serves
 * every app's reminders.
 */
import { createApolloClient } from '@geeksuite/api-client';
import { gql } from '@apollo/client';

const TIMEOUT_MS = 30000;

const SLOT = '{ on at }';
const FIELDS = `meals { breakfast ${SLOT} lunch ${SLOT} dinner ${SLOT} } meds { morning ${SLOT} afternoon ${SLOT} evening ${SLOT} bedtime ${SLOT} }`;

const GET_REMINDERS = gql`query GetFitnessReminders { fitnessReminders { ${FIELDS} } }`;
const SET_REMINDERS = gql`mutation SetFitnessReminders($input: FitnessRemindersInput!) { setFitnessReminders(input: $input) { ${FIELDS} } }`;
const GET_VAPID_KEY = gql`query GetPushVapidKey { pushVapidKey }`;
const SAVE_SUBSCRIPTION = gql`
  mutation SaveFitnessPushSubscription($endpoint: String!, $keys: FitnessPushKeysInput!, $userAgent: String, $timeZone: String!) {
    saveFitnessPushSubscription(endpoint: $endpoint, keys: $keys, userAgent: $userAgent, timeZone: $timeZone) { id }
  }
`;
const REMOVE_SUBSCRIPTION = gql`
  mutation RemoveFitnessPushSubscription($endpoint: String!) { removeFitnessPushSubscription(endpoint: $endpoint) }
`;

let client = null;
const apollo = () => {
  client ||= createApolloClient('fitnessgeek');
  return client;
};
const context = { timeoutMs: TIMEOUT_MS };

const read = async (query) => (await apollo().query({ query, fetchPolicy: 'no-cache', context })).data;
const write = async (mutation, variables) => (await apollo().mutate({ mutation, variables, context })).data;

export const remindersService = {
  async getReminders() {
    const reminders = (await read(GET_REMINDERS))?.fitnessReminders;
    if (!reminders?.meals || !reminders?.meds) throw new Error('No reminders in the response');
    return reminders;
  },
  async setReminders(input) {
    return (await write(SET_REMINDERS, { input }))?.setFitnessReminders;
  },
  async getVapidKey() {
    return (await read(GET_VAPID_KEY))?.pushVapidKey || null;
  },
  async saveSubscription(subscription) {
    return (await write(SAVE_SUBSCRIPTION, subscription))?.saveFitnessPushSubscription;
  },
  async removeSubscription(endpoint) {
    return (await write(REMOVE_SUBSCRIPTION, { endpoint }))?.removeFitnessPushSubscription;
  },
};

export default remindersService;
