/**
 * useNotificationAction — what a reminder notification asked for, done in
 * the app (2026-11-29, UX review §4; public/push-sw.js).
 *
 * The notification's buttons open `/today?task=<id>&act=done` or
 * `act=tomorrow`; a tap on the notification opens `/today?task=<id>`. Once
 * the list has loaded, this finds that task in the signed-in person's own
 * list and ticks it, moves it to tomorrow (each with the usual Undo), or
 * opens it. The parameters are then taken out of the address, so a reload
 * or Back does not do it twice. An id that is not on the list (finished
 * elsewhere, deleted) does nothing.
 */
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isDone, taskId } from '../utils/penViews';
import { isCheckable } from '../components/pen/penKinds';

export default function useNotificationAction({ pen, open }) {
  const [params, setParams] = useSearchParams();
  const handled = useRef(null);
  const id = params.get('task');
  const act = params.get('act');

  useEffect(() => {
    if (!id || !pen.loaded) return;
    const key = `${id}|${act || ''}`;
    if (handled.current === key) return;
    handled.current = key;
    const next = new URLSearchParams(params);
    next.delete('task');
    next.delete('act');
    setParams(next, { replace: true });
    const task = (pen.corpus || []).find((t) => taskId(t) === id);
    if (!task) return;
    if (act === 'done') {
      if (!isDone(task) && isCheckable(task)) pen.toggleDone(task);
      return;
    }
    if (act === 'tomorrow') {
      if (!isDone(task)) pen.moveToTomorrow(task);
      return;
    }
    open?.(task);
  }, [id, act, params, setParams, pen, open]);
}
