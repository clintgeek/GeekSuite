/**
 * Two fingers move the page; they do not zoom it (Chef, 2026-12-22: the pinch
 * kept firing by accident and was never used on purpose).
 *
 * tldraw reads a pinch as pan + zoom. Its pinch events carry the zoom the
 * fingers ask for in `point.z`, so every pinch event is rewritten to ask for
 * the zoom the camera already has: the two-finger pan still works, the zoom
 * does not move. Zoom stays in the toolbar's Zoom menu and on Ctrl + wheel.
 *
 * Instance-level, so it dies with the editor. Returns the undo (tests).
 */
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
