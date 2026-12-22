import { describe, it, expect, vi } from 'vitest';
import { lockPinchZoom, guardTouchCamera } from '../../utils/lockPinchZoom';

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

describe('guardTouchCamera', () => {
    const setup = () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const seen = [];
        const editor = {
            camera: { x: 0, y: -300, z: 1 },
            getCamera() { return this.camera; },
            setCamera: vi.fn(function setCamera(c) { this.camera = c; }),
            dispatch(info) { seen.push(info); },
        };
        const off = guardTouchCamera(editor, container);
        const fire = (_unused, type, init) => {
            const e = new MouseEvent(type, { bubbles: true, clientX: init.x, clientY: init.y });
            Object.defineProperty(e, 'pointerId', { value: init.id });
            Object.defineProperty(e, 'pointerType', { value: init.type || 'touch' });
            if (init.width) Object.defineProperty(e, 'width', { value: init.width });
            (type === 'pointerdown' ? container : window).dispatchEvent(e);
        };
        const pinch = (name = 'pinch') => editor.dispatch({ type: 'pinch', name, point: { x: 1, y: 1, z: 2 }, delta: { x: 0, y: 5 } });
        return { editor, seen, fire, pinch, off, container };
    };

    it('lets two small fingers, well apart, pan (and never zoom)', () => {
        const { fire, pinch, seen } = setup();
        fire(null, 'pointerdown', { id: 1, x: 100, y: 100 });
        fire(null, 'pointerdown', { id: 2, x: 300, y: 100 });
        pinch();
        expect(seen).toHaveLength(1);
        expect(seen[0].point.z).toBe(1);
    });

    it('drops a pinch made by a wide contact, or by fingers pressed together', () => {
        const a = setup();
        a.fire(null, 'pointerdown', { id: 1, x: 100, y: 100, width: 40 });
        a.fire(null, 'pointerdown', { id: 2, x: 300, y: 100 });
        a.pinch(); a.pinch('pinch_start');
        expect(a.seen).toHaveLength(0);
        a.pinch('pinch_end');
        expect(a.seen).toHaveLength(1); // the end always passes
        const b = setup();
        b.fire(null, 'pointerdown', { id: 1, x: 100, y: 100 });
        b.fire(null, 'pointerdown', { id: 2, x: 130, y: 110 });
        b.pinch();
        expect(b.seen).toHaveLength(0);
    });

    it('when the pen arrives after the hand, the page goes back to where the hand landed', () => {
        const { editor, fire } = setup();
        fire(null, 'pointerdown', { id: 1, x: 100, y: 100 });
        fire(null, 'pointerdown', { id: 2, x: 300, y: 100 });
        editor.camera = { x: 0, y: -900, z: 1 }; // the palm scrolled it
        fire(null, 'pointermove', { id: 9, type: 'pen', x: 200, y: 200 });
        expect(editor.setCamera).toHaveBeenCalledWith({ x: 0, y: -300, z: 1 }, { immediate: true });
        expect(editor.camera.y).toBe(-300);
    });

    it('a scroll that ended before the pen came is left alone, and undo restores dispatch', () => {
        const { editor, fire, off, seen } = setup();
        fire(null, 'pointerdown', { id: 1, x: 100, y: 100 });
        fire(null, 'pointerup', { id: 1, x: 100, y: 100 });
        fire(null, 'pointermove', { id: 9, type: 'pen', x: 200, y: 200 });
        expect(editor.setCamera).not.toHaveBeenCalled();
        off();
        editor.dispatch({ type: 'pinch', name: 'pinch', point: { x: 0, y: 0, z: 3 } });
        expect(seen[0].point.z).toBe(3);
    });
});
