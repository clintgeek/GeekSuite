import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import useNoteStore from './noteStore';
import { getMe, loginRedirect, logout as logoutServer, onLogout as onLogoutBroadcast, startRefreshTimer, stopRefreshTimer, createSessionKeeper, clearCachedUser } from '@geeksuite/auth';
import { reset as resetUserStore } from '../utils/resetUserStore';
import { apolloClient } from '../apolloClient';
import { closeDeviceLibrary, openDeviceLibrary, pauseDeviceLibrary } from '../offline/deviceLibrary.js';

const useAuthStore = create(
    persist(
        (set, get) => {
            const syncUserFromSession = async () => {
                const currentUser = await getMe();
                if (currentUser) {
                    set({ user: currentUser, isAuthenticated: true });
                    try {
                        const noteStore = useNoteStore.getState();
                        await noteStore.fetchNotes?.();
                    } catch {
                        // ignore downstream fetch errors
                    }
                    return true;
                }

                set({ user: null, isAuthenticated: false });
                return false;
            };

            return {
                user: null,
                isAuthenticated: false,
                isLoading: false,
                error: null,
                // True while /api/me can't be reached (server down, a 502 mid
                // restart, no signal). The last known user stays signed in.
                connectionProblem: false,

                _logoutUnsubscribe: null,
                _keeper: null,

                clearError: () => set({ error: null }),

                login: async () => {
                    set({ error: null, isLoading: true });
                    try {
                        const restored = await syncUserFromSession();
                        if (restored) {
                            return { authenticated: true };
                        }
                    } catch (error) {
                        console.warn('Cookie-first login attempt failed', error);
                    } finally {
                        set({ isLoading: false });
                    }

                    loginRedirect('notegeek', window.location.href, 'login');
                    return { redirected: true };
                },

                register: async () => {
                    loginRedirect('notegeek', window.location.href, 'register');
                    return { redirected: true };
                },

                logout: async () => {
                    get()._keeper?.stop();
                    // Signing out leaves nothing of this person's on the device.
                    closeDeviceLibrary();
                    stopRefreshTimer();
                    resetUserStore();
                    await logoutServer();
                    set({ user: null, isAuthenticated: false, error: null });
                },

                hydrateUser: async () => {
                    let unsubscribe = get()._logoutUnsubscribe;
                    if (!unsubscribe) {
                        unsubscribe = onLogoutBroadcast(() => {
                            get()._keeper?.stop();
                            clearCachedUser();
                            closeDeviceLibrary();
                            stopRefreshTimer();
                            resetUserStore();
                            set({ user: null, isAuthenticated: false, error: null });
                            try {
                                const noteStore = useNoteStore.getState();
                                noteStore.clearNotes?.();
                            } catch {
                                // ignore
                            }
                        });
                        set({ _logoutUnsubscribe: unsubscribe });
                    }

                    // The suite's session keeper (OFFLINE_PLAN A1): only a
                    // 401 that survived a refresh signs out. An unreachable
                    // server keeps the last known user, and a known user is
                    // shown before the check answers.
                    get()._keeper?.stop();
                    set({ isLoading: true, error: null });
                    return new Promise((resolve) => {
                        let timerStarted = false;
                        let notesWanted = true;
                        const loadNotes = () => {
                            if (!notesWanted) return;
                            notesWanted = false;
                            try {
                                Promise.resolve(useNoteStore.getState().fetchNotes?.()).catch(() => {});
                            } catch {
                                // ignore downstream fetch errors
                            }
                        };
                        const keeper = createSessionKeeper({
                            getMe,
                            onUser: (me) => {
                                // Before the routes mount: the list and the
                                // notes read this device's copy as they open.
                                openDeviceLibrary(me, apolloClient);
                                set({ user: me, isAuthenticated: true, error: null });
                                loadNotes();
                                if (!timerStarted) {
                                    timerStarted = true;
                                    startRefreshTimer(() => {
                                        timerStarted = false;
                                        clearCachedUser();
                                        set({ user: null, isAuthenticated: false, error: null });
                                    });
                                }
                            },
                            onSignedOut: () => {
                                if (timerStarted) {
                                    timerStarted = false;
                                    stopRefreshTimer();
                                }
                                // The session ended; the same person signing
                                // back in finds their copy still here.
                                pauseDeviceLibrary();
                                set({ user: null, isAuthenticated: false });
                            },
                            onConnectionProblem: (problem) => {
                                // The list load that went out with the cached
                                // user failed with the server; ask again when
                                // it answers.
                                if (problem) notesWanted = true;
                                set({ connectionProblem: problem });
                            },
                            onSettled: () => {
                                set({ isLoading: false });
                                resolve(get().isAuthenticated);
                            },
                        });
                        set({ _keeper: keeper });
                        keeper.start();
                    });
                },
            };
        },
        {
            name: 'auth-storage',
            version: 2,
            partialize: () => ({}),
            migrate: () => ({}),
            merge: (_persistedState, currentState) => currentState,
        }
    )
);

export default useAuthStore;