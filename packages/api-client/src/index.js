import React from 'react';
import { ApolloClient, ApolloLink, InMemoryCache, ApolloProvider, createHttpLink } from '@apollo/client';
import { setContext } from '@apollo/client/link/context';

// Use env var if set, otherwise fallback to relative /graphql
const envUri = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_GRAPHQL_API_URL : process.env.VITE_GRAPHQL_API_URL;
const GRAPHQL_API_URI = envUri || '/graphql';

const httpLink = createHttpLink({
    uri: GRAPHQL_API_URI,
    credentials: 'include',
});

// Exported (not just used below) so it can be unit-tested directly without
// standing up a whole ApolloClient/link chain.
export const authLink = setContext(async (_, { headers }) => {
    // A refresh in flight (the app just came back to the front, or another
    // operation hit a 401) is about to replace the token: wait for it rather
    // than send the old one. Resolves at once when there is none.
    await waitForRefresh();
    // Extract token. In GeekSuite, it might be stored in localStorage by auth pkg.
    // Guarded: blocked/private-mode storage throws on access, and that must not
    // fail every operation — the session cookie still authenticates (A6).
    let token = null;
    try {
        token = localStorage.getItem('geek_token');
    } catch {
        token = null;
    }
    // Double-submit CSRF token for basegeek (see DOCS/CONTEXT.md "CSRF: the
    // double-submit token"). GraphQL is POST-only, so every query and mutation
    // goes through this link; csrfHeaders() with no method reads geek_csrf off
    // document.cookie and returns {} when there is none yet, so it's harmless
    // to attach on queries too.
    const nextHeaders = { ...headers, ...csrfHeaders() };
    if (token) {
        nextHeaders.authorization = `Bearer ${ token }`;
    }
    return { headers: nextHeaders };
});

import { onError } from '@apollo/client/link/error';
import { Observable } from '@apollo/client/utilities';
import { reachability, isUnreachable } from '@geeksuite/offline';
import {
    logout,
    loginRedirect,
    csrfHeaders,
    isCsrfFailure,
    triggerCsrfReloadOnce,
    refreshSession,
    waitForRefresh,
    isSessionExpiredError,
    runBeforeLeave,
} from '@geeksuite/auth';

/**
 * errorLink, exported for testing: the shared Apollo error link every
 * consumer app's client goes through.
 *
 * ## Stale-tab CSRF heal (2026-09-05)
 *
 * A tab whose JS predates the CSRF rollout — or whose `geek_csrf` cookie
 * rotated out from under it (another tab refreshed) — posts a mutation with
 * no header, or a stale one. basegeek's csrfTokenGuard rejects it as a plain
 * HTTP 403 *before* GraphQL ever executes, which Apollo Client surfaces as a
 * `networkError` (not a `graphQLErrors` entry) carrying `statusCode: 403` and
 * `result: { error: 'csrf_token_missing' | 'csrf_token_invalid' }`.
 *
 * `forward(operation)` re-sends the operation through the rest of the chain
 * — `authLink` then `httpLink` — and `authLink` re-reads `geek_csrf` off
 * `document.cookie` fresh on every pass (see its comment above), so simply
 * forwarding again already picks up a cookie that was just (re)issued or
 * rotated; there is nothing extra to stamp here.
 *
 * `onError` only invokes this handler once per *original* failure — if the
 * observable we hand back from a retry fails too, Apollo just propagates
 * that new error without calling us again. So "retry once, then reload if it
 * fails the same way" has to be handled by hand inside the Observable we
 * return, rather than by relying on a second invocation of this function.
 * `triggerCsrfReloadOnce()` is the same reload guard `@geeksuite/auth`'s
 * axios interceptor uses, so a tab that trips this from both a GraphQL call
 * and a REST call still only reloads once.
 */
/**
 * A tab whose JavaScript is older than the gateway's schema asks for fields
 * that no longer exist, and the gateway rejects the whole operation with
 * `GRAPHQL_VALIDATION_FAILED` (HTTP 400). Nothing about the session is wrong,
 * and retrying cannot help: the page has to load the new bundle. Found
 * 2026-09-25 when a Firefox tab kept a pre-deploy GameGeek bundle and every
 * "Save view" failed silently after `GameProfile.steamId` was removed.
 *
 * Reload at most once per STALE_RELOAD_WINDOW_MS per tab. A real mismatch that
 * a reload cannot fix (a new frontend briefly ahead of basegeek during a
 * deploy) must not become a reload loop.
 */
export const STALE_RELOAD_KEY = 'geeksuite:stale-bundle-reload-at';
export const STALE_RELOAD_WINDOW_MS = 10 * 60 * 1000;

export function isSchemaMismatch(graphQLErrors, networkError) {
    const hit = (errs) => Array.isArray(errs)
        && errs.some((e) => e?.extensions?.code === 'GRAPHQL_VALIDATION_FAILED');
    return hit(graphQLErrors) || hit(networkError?.result?.errors);
}

export function reloadForStaleBundleOnce(now = Date.now()) {
    if (typeof window === 'undefined' || !window.location) return false;
    try {
        const last = Number(window.sessionStorage?.getItem(STALE_RELOAD_KEY) || 0);
        if (last && now - last < STALE_RELOAD_WINDOW_MS) return false;
        window.sessionStorage?.setItem(STALE_RELOAD_KEY, String(now));
    } catch {
        // No sessionStorage (private mode, blocked storage): without a guard
        // a reload could loop, so don't reload at all.
        return false;
    }
    // Give the app a moment to save drafts before the page goes
    // (`geeksuite:before-reload`, onBeforeLeave — SUITE_REVIEW_2026-11 A4).
    // Capped inside runBeforeLeave, so a stuck hook cannot stop the reload.
    runBeforeLeave('stale-bundle').then(
        () => window.location.reload(),
        () => window.location.reload(),
    );
    return true;
}

/**
 * Is this GraphQL error "you are not signed in"? (SUITE_REVIEW_2026-11 S2.)
 *
 * The gateway's one shape is `extensions.code === 'UNAUTHENTICATED'`
 * (graphql/shared/auth.js). Older modules still throw a bare
 * `Error('Unauthorized')` (Apollo reports it as INTERNAL_SERVER_ERROR) or
 * `extensions.code: 'UNAUTHORIZED'`, so those are still read as a session
 * problem until every module has moved.
 *
 * What is NOT a session problem any more:
 *   - a message that merely contains "401" — an id, a count, a title in an
 *     error message used to fire a refresh and replay the operation;
 *   - `extensions.code === 'FORBIDDEN'` — signed in, not allowed. Refreshing
 *     cannot change the answer, and every refresh is a rotation the reuse
 *     detector has to forgive.
 */
export function isUnauthenticatedGraphQLError(err) {
    const code = err?.extensions?.code;
    if (code === 'UNAUTHENTICATED' || code === 'UNAUTHORIZED') return true;
    if (code === 'FORBIDDEN') return false;
    return typeof err?.message === 'string' && err.message.includes('Unauthorized');
}

function isMutation(operation) {
    const defs = operation?.query?.definitions;
    return Array.isArray(defs)
        && defs.some((d) => d?.kind === 'OperationDefinition' && d.operation === 'mutation');
}

/**
 * May an operation that failed UNAUTHENTICATED be sent again after the
 * refresh? Always for a query. For a mutation, only when nothing in it ran:
 * a response carrying any non-null top-level `data` means part of it
 * executed, and replaying it would do that part twice (A6).
 */
export function mayReplayAfterRefresh(operation, response) {
    if (!isMutation(operation)) return true;
    const data = response?.data;
    if (!data || typeof data !== 'object') return true;
    return !Object.values(data).some((v) => v !== null && v !== undefined);
}

export const errorLink = (appName) => onError(({ graphQLErrors, networkError, response, operation, forward }) => {
    if (isSchemaMismatch(graphQLErrors, networkError)) {
        // An operation that asks for fields an older gateway may not have yet,
        // and falls back by itself (context `newFields: true`), is not a stale
        // bundle: the newer side is this tab (NoteGeek's search-hit find).
        if (operation?.getContext?.()?.newFields) return;
        reloadForStaleBundleOnce();
        return;
    }

    if (networkError && isCsrfFailure(networkError.statusCode, networkError.result)) {
        return new Observable((observer) => {
            const sub = forward(operation).subscribe({
                next: (result) => observer.next(result),
                error: (retryError) => {
                    // Never reaches here for any other networkError —
                    // isCsrfFailure() gates on basegeek's specific CSRF codes.
                    if (isCsrfFailure(retryError.statusCode, retryError.result)) {
                        triggerCsrfReloadOnce();
                    }
                    observer.error(retryError);
                },
                complete: () => observer.complete(),
            });
            return () => sub.unsubscribe();
        });
    }

    // "The session is dead" and "nobody could check the session" are
    // different answers, and only the first justifies throwing the user out.
    //
    // basegeek's auth middleware answers an unreachable validator with a 503 +
    // `Retry-After` (code `AUTH_UNAVAILABLE`) rather than letting the request
    // run anonymously into an UNAUTHENTICATED resolver error — the shape that
    // logged every open tab in the suite out whenever basegeek got slow
    // (BURN_REVIEW_2 §3). A 5xx must therefore stop here: it is a retryable
    // failure of the infrastructure, not a verdict on this session. The
    // legacy 'Unauthorized' substring check below is loose enough that a 5xx
    // body could otherwise trip it, so the guard is explicit rather than
    // implied by `statusCode !== 401`.
    if (networkError && networkError.statusCode >= 500) {
        return;
    }

    let unauthenticated = false;

    if (graphQLErrors) {
        unauthenticated = graphQLErrors.some(isUnauthenticatedGraphQLError);
    }

    if (networkError && networkError.statusCode === 401) {
        unauthenticated = true;
    }

    if (unauthenticated) {
        // An expired access token is not an expired session (REVIEW_2026-10
        // B1). The token lives an hour and the 50-minute refresh timer sleeps
        // while Android has the app in the background, so "open the app after
        // a while, tap something" used to land here and log out. Refresh once
        // — shared with every other operation failing at the same moment and
        // with the REST client, see refreshSession() — then send the
        // operation again; authLink re-reads the new token on the way out.
        //
        // Only a refresh that says the session is over (401/403/400) logs out.
        // A refresh that couldn't happen (offline, a 502 mid-restart) is
        // surfaced as this operation's error and the session is left alone.
        //
        // As with the CSRF heal above, onError won't be called again for the
        // retry's own failure, so a second 401 just reaches the caller.
        // A 401 that also carries `data` (a resolver that set
        // `extensions.http.status`, e.g. TodoGeek's task reads) is delivered
        // by HttpLink TWICE — `next(result)` then `error(err)` — so onError
        // calls this handler twice for one operation. Only the first runs the
        // refresh-and-replay; the second gets an observable that never emits,
        // so the operation is sent again once, not twice.
        if (operation.getContext?.().geeksuiteAuthRetry) {
            return new Observable(() => {});
        }
        operation.setContext?.({ geeksuiteAuthRetry: true });
        const replay = networkError ? true : mayReplayAfterRefresh(operation, response);
        return new Observable((observer) => {
            let sub = null;
            let closed = false;
            refreshSession().then(
                () => {
                    if (closed) return;
                    if (!replay) {
                        // Part of this mutation ran: the session is renewed
                        // for what comes next, but this one is not sent twice.
                        observer.next(response);
                        observer.complete();
                        return;
                    }
                    sub = forward(operation).subscribe({
                        next: (result) => observer.next(result),
                        error: (retryError) => observer.error(retryError),
                        complete: () => observer.complete(),
                    });
                },
                (refreshError) => {
                    if (closed) return;
                    if (isSessionExpiredError(refreshError)) {
                        // Let the app save drafts first (`geeksuite:session-ending`,
                        // onBeforeLeave — SUITE_REVIEW_2026-11 A5), then log out to
                        // clear tokens and broadcast to other tabs, then sign in.
                        runBeforeLeave('session-ending')
                            .then(() => logout())
                            .then(() => {
                                if (appName) {
                                    loginRedirect(appName, window.location.href);
                                }
                            }).catch((e) => console.error('GeekSuite Apollo 401 logout failed:', e));
                        if (networkError) observer.error(networkError);
                        else {
                            observer.next(response);
                            observer.complete();
                        }
                        return;
                    }
                    observer.error(refreshError);
                },
            );
            return () => {
                closed = true;
                if (sub) sub.unsubscribe();
            };
        });
    }
});

/**
 * An OPT-IN request timeout (2026-11-15, NoteGeek/TodoGeek plan 1.10).
 *
 * A request with `context: { timeoutMs }` is aborted and fails with a
 * `TimeoutError` (`networkError.name === 'TimeoutError'`, `.timeout === true`)
 * once that many milliseconds pass without an answer. Without `timeoutMs`
 * nothing changes: there is deliberately NO default, because several apps
 * run long AI calls through this same client and a suite-wide limit would cut
 * them off. TodoGeek's add box used to freeze for as long as a stalled
 * request did; it now asks for ~15 s and retries with the same clientId.
 *
 * Sits before authLink, so a wait for a session refresh counts against the
 * limit too — the person is waiting either way.
 */
export class TimeoutError extends Error {
    constructor(ms) {
        super(`The request timed out after ${ Math.round(ms / 1000) } s`);
        this.name = 'TimeoutError';
        this.timeout = true;
    }
}

export const timeoutLink = new ApolloLink((operation, forward) => {
    const ms = Number(operation.getContext().timeoutMs);
    if (!Number.isFinite(ms) || ms <= 0) return forward(operation);
    return new Observable((observer) => {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) {
            const { fetchOptions } = operation.getContext();
            operation.setContext({ fetchOptions: { ...(fetchOptions || {}), signal: controller.signal } });
        }
        let settled = false;
        let sub = null;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            if (sub) sub.unsubscribe();
            if (controller) controller.abort();
            observer.error(new TimeoutError(ms));
        }, ms);
        sub = forward(operation).subscribe({
            next: (result) => { if (!settled) observer.next(result); },
            error: (err) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                observer.error(err);
            },
            complete: () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                observer.complete();
            },
        });
        return () => {
            clearTimeout(timer);
            if (sub) sub.unsubscribe();
        };
    });
});

/**
 * Tells @geeksuite/offline whether the gateway is answering (2026-11-30,
 * DOCS/OFFLINE_PLAN.md §3.1). `navigator.onLine` stays true when the server
 * is off or restarting, so the only honest signal is whether requests come
 * back. Outermost in the chain: it sees what the caller sees, after any
 * refresh-and-replay errorLink did. A refusal (400, 401, a GraphQL error)
 * still counts as reachable; only no answer, a timeout, or a proxy's
 * 502/503/504 does not. A request the page itself cancelled says nothing.
 */
export const reachabilityLink = (signal = reachability) => new ApolloLink((operation, forward) => new Observable((observer) => {
    const sub = forward(operation).subscribe({
        next: (result) => {
            signal.report(true);
            observer.next(result);
        },
        error: (err) => {
            if (err?.name !== 'AbortError') signal.report(!isUnreachable(err));
            observer.error(err);
        },
        complete: () => observer.complete(),
    });
    return () => sub.unsubscribe();
}));

export const createApolloClient = (appName) => new ApolloClient({
    link: reachabilityLink().concat(errorLink(appName)).concat(timeoutLink).concat(authLink).concat(httpLink),
    cache: new InMemoryCache()
});

/**
 * A shared provider so all GeekSuite frontend apps use the same Apollo Client configuration.
 */
export function GeekSuiteApolloProvider({ children, appName }) {
    const client = React.useMemo(() => createApolloClient(appName), [appName]);
    return React.createElement(ApolloProvider, { client }, children);
}

// Reading sketches nobody has open (backgroundReader.js).
export { createBackgroundReader, setOpenSketch, getOpenSketch, sketchClosed, onReadLimit, reportReadLimit } from './backgroundReader.js';
