import { restClient } from './restClient.js';

// REST, not GraphQL: the OAuth round trip is a browser redirect to the
// backend (/api/google-health/callback), so this feature lives beside the
// gateway rather than inside it. Every call unwraps { success, data }.
const unwrap = (res) => res.data?.data;

export const googleHealthClient = {
  status: async () => unwrap(await restClient.get('/google-health/status')),
  connectUrl: async () => (unwrap(await restClient.get('/google-health/connect')) || {}).url,
  syncNow: async () => unwrap(await restClient.post('/google-health/sync', { days: 3 })),
  disconnect: async () => unwrap(await restClient.delete('/google-health/disconnect')),
  compare: async (days = 14) => unwrap(await restClient.get('/google-health/compare', { params: { days } })),
  setSource: async (source) => unwrap(await restClient.put('/google-health/source', { source })),
};

export default googleHealthClient;
