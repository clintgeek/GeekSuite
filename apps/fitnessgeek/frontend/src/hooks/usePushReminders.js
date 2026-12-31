/**
 * The device half of reminders, modelled on TodoGeek's hook of the same name.
 *
 * `usePushReminders` is for Settings: what this device can do, and asking,
 * subscribing and unsubscribing it. `useReminderPushRefresh` runs on every open
 * and sends an existing subscription again with the time zone the device is in
 * now. Only `askPermission` ever prompts.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { remindersService } from '../services/remindersService.js';
import logger from '../utils/logger.js';

/** A worker that never registered would leave `ready` hanging for ever. */
const READY_TIMEOUT_MS = 10000;

/** base64url text to the raw bytes `pushManager.subscribe` wants. */
function keyBytes(base64url) {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(window.atob(base64), (c) => c.charCodeAt(0));
}

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => navigator.standalone === true
  || Boolean(window.matchMedia?.('(display-mode: standalone)').matches);

/** 'ios-install' | 'unsupported' | 'denied' | 'ready' */
function deviceState() {
  // An iPhone gets web push only from the Home Screen app.
  if (isIos() && !isInstalled()) return 'ios-install';
  if (!supported()) return 'unsupported';
  return Notification.permission === 'denied' ? 'denied' : 'ready';
}

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

async function registration() {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('The app is not ready for notifications')), READY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, late]);
  } finally {
    clearTimeout(timer);
  }
}

const currentSubscription = async () => (await registration()).pushManager.getSubscription();

async function save(subscription) {
  const { endpoint, keys } = subscription.toJSON();
  await remindersService.saveSubscription({
    endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    userAgent: navigator.userAgent?.slice(0, 200) || null,
    timeZone: deviceZone(),
  });
}

export function useReminderPushRefresh(userKey) {
  // The zone and day last sent: a foreground sends again when either moved.
  const sent = useRef(null);

  useEffect(() => {
    if (!userKey) return undefined;
    const refresh = async () => {
      if (!supported() || Notification.permission !== 'granted') return;
      const mark = `${userKey}|${deviceZone()}|${new Date().toDateString()}`;
      if (sent.current === mark) return;
      sent.current = mark;
      try {
        const subscription = await currentSubscription();
        if (subscription) await save(subscription);
        else sent.current = null;
      } catch (err) {
        sent.current = null;
        logger.warn('Could not refresh the reminder subscription', err);
      }
    };
    refresh();
    const onShow = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [userKey]);
}

export default function usePushReminders() {
  const [device, setDevice] = useState(deviceState);
  // null until known: nothing is said about this device before then.
  const [subscribed, setSubscribed] = useState(null);
  // undefined: not answered yet; null: the server has no keys.
  const [vapidKey, setVapidKey] = useState(undefined);

  useEffect(() => {
    let gone = false;
    remindersService.getVapidKey()
      .then((key) => { if (!gone) setVapidKey(key); })
      .catch((err) => logger.warn('Could not read the push key', err));
    return () => { gone = true; };
  }, []);

  // On arrival, and on coming back from the browser's or phone's settings.
  useEffect(() => {
    let gone = false;
    const look = async () => {
      const state = deviceState();
      setDevice(state);
      if (state !== 'ready') return;
      try {
        const subscription = await currentSubscription();
        if (!gone) setSubscribed(Boolean(subscription) && Notification.permission === 'granted');
      } catch {
        if (!gone) setSubscribed(false);
      }
    };
    look();
    const onShow = () => { if (document.visibilityState === 'visible') look(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { gone = true; document.removeEventListener('visibilitychange', onShow); };
  }, []);

  /** Call straight from the tap: iOS only prompts inside one. */
  const askPermission = useCallback(() => {
    if (Notification.permission !== 'default') return Promise.resolve(Notification.permission);
    return Promise.resolve(Notification.requestPermission()).then((answer) => {
      setDevice(deviceState());
      return answer;
    });
  }, []);

  const subscribe = useCallback(async () => {
    const key = vapidKey || await remindersService.getVapidKey();
    if (!key) throw new Error('Reminders are not set up on the server');
    const { pushManager } = await registration();
    const subscription = (await pushManager.getSubscription())
      || (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    await save(subscription);
    setSubscribed(true);
  }, [vapidKey]);

  const unsubscribe = useCallback(async () => {
    if (!supported()) return;
    const subscription = await currentSubscription();
    if (subscription) {
      // The server's row first, so it never pushes into the void.
      await remindersService.removeSubscription(subscription.endpoint);
      await subscription.unsubscribe();
    }
    setSubscribed(false);
  }, []);

  return {
    device: device === 'ready' && vapidKey === null ? 'server-off' : device,
    subscribed,
    askPermission,
    subscribe,
    unsubscribe,
  };
}
