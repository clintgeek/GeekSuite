/**
 * Shared REST client for fitnessgeek frontend services.
 *
 * All services that talk to the fitnessgeek backend's REST endpoints use this
 * single axios instance so that token attachment and refresh-token rotation go
 * through the canonical @geeksuite/auth interceptor rather than each service
 * reading localStorage directly.
 */

import axios from 'axios';
import { setupAxiosInterceptors, loginRedirect } from '@geeksuite/auth';
import { isPageInsteadOfData, notOurAnswer, reach, reportOutcome } from '../offline/unreachable.js';

export const restClient = axios.create({
  baseURL: '/api',
  timeout: 30000,
  withCredentials: true,
});

setupAxiosInterceptors(restClient, () => {
  loginRedirect('fitnessgeek', window.location.href);
});

// A shop's Wi-Fi answers /api/* with 200 and its sign-in page. Read as data it
// was "nothing logged" and "no such barcode"; it is "no signal".
restClient.interceptors.response.use(
  (response) => {
    if (isPageInsteadOfData(response)) {
      const err = notOurAnswer();
      reportOutcome(err);
      return Promise.reject(err);
    }
    // A GET may have come from the service worker's cache.
    if ((response.config?.method || 'get').toLowerCase() !== 'get') reach.report(true);
    return response;
  },
  (err) => {
    reportOutcome(err);
    return Promise.reject(err);
  },
);
