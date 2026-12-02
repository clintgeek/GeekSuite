import React, { useRef } from 'react';
import { Box } from '@mui/material';
import { useEditor, useValue } from '@tldraw/tldraw';
import { isPaperSheetShape } from '@geeksuite/ui';
import { shapeSample } from '@geeksuite/ink';

/**
 * LassoLayer — "Circle to make a task" on a handwritten note (the gesture
 * GeekDay's day page has; apps/geekday/frontend/src/ink/InkCanvas.jsx).
 *
 * A layer above tldraw's canvas. While the lasso is on it takes the pointer,
 * so tldraw underneath never sees the drag: nothing is drawn, moved or
 * selected, and the loop is never a shape (never saved, never undone).
 * `onFinish(points)` gets the drag in layer px; which strokes that encloses
 * is @geeksuite/ink's `lassoSelection`, in page units (HandwrittenEditor).
 *
 * While the lasso is on the page does not pan: the layer has the pointer. A
 * finger draws the loop unless tldraw is in pen mode (a hand resting beside
 * the pen must not circle anything).
 */

/** A lasso drag shorter than this many CSS px, end to end, is a tap. */
export const LASSO_TAP_SLOP_PX = 10;

const pathData = (points) => `M${points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L')} Z`;

/** Layer px → page units, for the camera as it is now. */
export const layerToPage = (points, camera) => {
    const z = camera?.z || 1;
    return points.map((p) => ({ x: p.x / z - (camera?.x || 0), y: p.y / z - (camera?.y || 0) }));
};

/** A page box → layer px. */
const pageBoxToLayer = (b, camera) => {
    const z = camera?.z || 1;
    return { x: (b.x + (camera?.x || 0)) * z, y: (b.y + (camera?.y || 0)) * z, w: b.w * z, h: b.h * z };
};

/**
 * The writing on the page as lasso samples. Never the template sheet: it is
 * paper, not ink, so it is never circled, tapped or sent to be read.
 *
 * A stroke directly on the page is its own points. Anything else (a typed
 * label, a shape, a photographed page, a stroke inside a group or frame) is
 * the centre of its page bounds.
 */
export function lassoSamples(editor) {
    const pageId = editor.getCurrentPageId?.();
    return (editor.getCurrentPageShapesSorted?.() || []).filter((shape) => !isPaperSheetShape(shape)).map((shape) => (
        (shape.parentId === pageId || shape.parentId == null) && (shape.type === 'draw' || shape.type === 'highlight') && shape.props?.segments
            ? shapeSample(shape)
            : shapeSample({ id: shape.id }, editor.getShapePageBounds?.(shape) || null)
    ));
}

export default function LassoLayer({ active, highlight, onFinish, onStart }) {
    const editor = useEditor();
    // The highlight is in page units: it follows the page as it pans and zooms.
    const camera = useValue('camera', () => editor.getCamera(), [editor]);
    const penMode = useValue('pen mode', () => Boolean(editor.getInstanceState?.()?.isPenMode), [editor]);
    const layerRef = useRef(null);
    const pathRef = useRef(null);
    const dragRef = useRef(null); // { pointerId, touch, rect, points: [{x, y}] in layer px }

    const setPath = (points) => {
        // The loop is drawn straight to the DOM: no React render per pointer move.
        if (pathRef.current) pathRef.current.setAttribute('d', points.length > 1 ? pathData(points) : '');
    };
    const pointOf = (e, rect) => ({ x: e.clientX - rect.left, y: e.clientY - rect.top });

    const onPointerDown = (e) => {
        if (!active) return;
        // The layer has the pointer: nothing under it (tldraw, the pen
        // button's eraser, the canvas's long-press menu) acts on this press.
        e.stopPropagation();
        if (dragRef.current) {
            // A second finger: a gesture, not a loop.
            if (e.pointerType === 'touch' && dragRef.current.touch) {
                try { layerRef.current?.releasePointerCapture?.(dragRef.current.pointerId); } catch { /* already released */ }
                dragRef.current = null;
                setPath([]);
            }
            return;
        }
        if (e.pointerType === 'touch' ? penMode : e.button !== 0) return;
        const rect = layerRef.current.getBoundingClientRect();
        dragRef.current = { pointerId: e.pointerId, touch: e.pointerType === 'touch', rect, points: [pointOf(e, rect)] };
        try { layerRef.current.setPointerCapture?.(e.pointerId); } catch { /* not capturable: fine */ }
        e.preventDefault();
        onStart?.();
        setPath(dragRef.current.points);
    };
    const onPointerMove = (e) => {
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointerId) return;
        const p = pointOf(e, drag.rect);
        const last = drag.points[drag.points.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) < 2) return;
        drag.points.push(p);
        setPath(drag.points);
    };
    const end = (e, cancelled) => {
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointerId) return;
        dragRef.current = null;
        try { layerRef.current?.releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
        setPath([]);
        if (!cancelled) onFinish(drag.points);
    };

    const pane = highlight?.bounds ? pageBoxToLayer(highlight.bounds, camera) : null;
    const box = pane ? { x: pane.x - 6, y: pane.y - 6, w: pane.w + 12, h: pane.h + 12 } : null;

    return (
        <Box
            ref={layerRef}
            data-ink-surface=""
            data-testid="sketch-lasso-layer"
            data-active={active ? 'true' : 'false'}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => end(e, false)}
            onPointerCancel={(e) => end(e, true)}
            onContextMenu={(e) => { if (active) e.preventDefault(); }}
            sx={{
                position: 'absolute',
                inset: 0,
                // Above the canvas, below the drawing toolbar (100).
                zIndex: 50,
                touchAction: 'none',
                pointerEvents: active ? 'auto' : 'none',
                cursor: active ? 'crosshair' : 'default',
                color: 'primary.main',
            }}
        >
            <svg aria-hidden="true" focusable="false" width="100%" height="100%" style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
                {box ? (
                    <rect
                        data-testid="sketch-lasso-highlight"
                        x={box.x}
                        y={box.y}
                        width={Math.max(1, box.w)}
                        height={Math.max(1, box.h)}
                        rx="8"
                        fill="currentColor"
                        fillOpacity="0.1"
                        stroke="currentColor"
                        strokeWidth="2"
                    />
                ) : null}
                <path ref={pathRef} d="" fill="currentColor" fillOpacity="0.06" stroke="currentColor" strokeWidth="2" strokeDasharray="7 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        </Box>
    );
}
