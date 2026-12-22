import { describe, it, expect, vi } from 'vitest';
import { lockPinchZoom } from '../../utils/lockPinchZoom';

const fakeEditor = (z = 1) => {
    const seen = [];
    const editor = { getCamera: () => ({ x: 0, y: 0, z }), dispatch(info) { seen.push(info); } };
    return { editor, seen };
};

describe('lockPinchZoom', () => {
    it('asks pinch events for the zoom the camera already has; the pan delta survives', () => {
        const { editor, seen } = fakeEditor(0.8);
        lockPinchZoom(editor);
        editor.dispatch({ type: 'pinch', name: 'pinch', point: { x: 10, y: 20, z: 2.5 }, delta: { x: 3, y: 4 } });
        expect(seen[0].point).toEqual({ x: 10, y: 20, z: 0.8 });
        expect(seen[0].delta).toEqual({ x: 3, y: 4 });
    });
    it('leaves every other event alone, and undoes cleanly', () => {
        const { editor, seen } = fakeEditor();
        const undo = lockPinchZoom(editor);
        const pointer = { type: 'pointer', name: 'pointer_down', point: { x: 1, y: 2, z: 0.5 } };
        editor.dispatch(pointer);
        expect(seen[0]).toBe(pointer);
        undo();
        editor.dispatch({ type: 'pinch', name: 'pinch', point: { x: 0, y: 0, z: 3 } });
        expect(seen[1].point.z).toBe(3);
    });
    it('tolerates a missing editor', () => {
        expect(() => lockPinchZoom(null)()).not.toThrow();
        void vi;
    });
});
