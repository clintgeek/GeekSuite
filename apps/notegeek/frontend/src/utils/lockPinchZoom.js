/**
 * Two fingers move the page; they do not zoom it (Chef, 2026-12-22: the pinch
 * kept firing by accident and was never used on purpose). And a resting palm
 * must not move it either.
 *
 * tldraw reads two touches as pan + zoom. Its pinch events carry the zoom the
 * fingers ask for in `point.z`, so:
 *   - `lockPinchZoom`  rewrites every pinch event to ask for the zoom the
 *     camera already has: the two-finger pan still works, the zoom does not.
 *   - `guardTouchCamera`  adds the shared palm rules (@geeksuite/ink
 *     palmGuard): a pinch/pan event is let through only while two small
 *     fingers, well apart, are down and no pen is near; and when the pen
 *     arrives while touches are already down, the page goes back to where it
 *     was when the first of them landed.
 *
 * Zoom stays in the toolbar's Zoom menu and on Ctrl + wheel.
 * Instance-level, so it dies with the editor. Both return their undo.
 */
import { createPalmGuard } from '@geeksuite/ink';

export function lockPinchZoom(editor) {
    if (!editor || typeof editor.dispatch !== 'function') return () => {};
    const original = editor.dispatch;
    editor.dispatch = function dispatchWithoutPinchZoom(info) {
        if (info?.type === 'pinch' && info.point) {
            return original.call(this, { ...info, point: { ...info.point, z: this.getCamera().z } });
        }
        return original.call(this, info);
    };
    return () => { editor.dispatch = original; };
}

export function guardTouchCamera(editor, container = editor?.getContainer?.()) {
    if (!editor || typeof editor.dispatch !== 'function') return () => {};
    const guard = createPalmGuard();
    const undoLock = lockPinchZoom(editor);
    const locked = editor.dispatch;
    editor.dispatch = function dispatchPalmGuarded(info) {
        // A pinch that is not two deliberate fingers is a hand resting on the
        // glass: tldraw never hears of it. The end always passes, so tldraw
        // is never left believing a pinch is still going.
        if (info?.type === 'pinch' && info.name !== 'pinch_end' && !guard.twoFingerScroll()) return this;
        return locked.call(this, info);
    };
    const onDown = (e) => {
        if (e.pointerType === 'pen') return onPen(e);
        if (e.pointerType === 'touch') guard.touchDown(e, editor.getCamera());
        return undefined;
    };
    const onMove = (e) => {
        if (e.pointerType === 'pen') return onPen(e);
        if (e.pointerType === 'touch') guard.touchMove(e);
        return undefined;
    };
    const onUp = (e) => {
        if (e.pointerType === 'pen') return onPen(e);
        if (e.pointerType === 'touch') guard.touchUp(e);
        return undefined;
    };
    function onPen(e) {
        const back = guard.pen(e);
        if (back) editor.setCamera?.(back, { immediate: true });
    }
    const opts = { capture: true, passive: true };
    const win = container?.ownerDocument?.defaultView || window;
    container?.addEventListener('pointerdown', onDown, opts);
    win.addEventListener('pointermove', onMove, opts);
    win.addEventListener('pointerup', onUp, opts);
    win.addEventListener('pointercancel', onUp, opts);
    return () => {
        container?.removeEventListener('pointerdown', onDown, opts);
        win.removeEventListener('pointermove', onMove, opts);
        win.removeEventListener('pointerup', onUp, opts);
        win.removeEventListener('pointercancel', onUp, opts);
        editor.dispatch = locked;
        undoLock();
    };
}
