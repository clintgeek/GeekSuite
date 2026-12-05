import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, within, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ThemeModeProvider from '../../../theme/ThemeModeProvider';
import HandwrittenEditor from '../../../components/editors/HandwrittenEditor';
import { DefaultColorStyle, DefaultSizeStyle } from '@tldraw/tldraw';
import userEvent from '@testing-library/user-event';

const AllProviders = ({ children }) => (
    <ThemeModeProvider>
            <MemoryRouter>{children}</MemoryRouter>
    </ThemeModeProvider>
);

// A tldraw mock that behaves like tldraw 2.4 where it matters. The previous
// mock let useEditor() work anywhere and accepted any argument, so it could
// not catch the 2026-09-26 bugs: the phone toolbar calling useEditor() outside
// <Tldraw> (a crash on every phone), updateViewportScreenBounds(element) (it
// wants a Box), the retired isDarkMode preference, and inline options and
// components objects that made tldraw rebuild its editor on every render.
//
// The canvas mirrors tldraw's own pointer handling (useCanvasEvents.ts): a
// button-2 press becomes `right_click` and draws nothing; only buttons 0, 1
// and 5 start a pointer_down; pointerup passes 0, 1, 2 and 5. A contextmenu
// that reaches it "opens" tldraw's (Radix) context menu. getPointerInfo is
// tldraw's, field for field. So the S Pen button is tested against the
// handlers it has to get around, not against a mock that would accept anything.
const tl = vi.hoisted(() => ({ renders: [], editors: [], contextMenus: [], longPresses: [], loads: [], exportToBlob: null, insertMedia: null }));

vi.mock('@tldraw/tldraw', async () => {
    const React = await import('react');
    const EditorContext = React.createContext(null);

    class Box {
        constructor(x, y, w, h) { Object.assign(this, { x, y, w, h }); }
        equals(o) { return !!o && o.x === this.x && o.y === this.y && o.w === this.w && o.h === this.h; }
    }

    const DefaultColorStyle = { id: 'tldraw:color' };
    const DefaultSizeStyle = { id: 'tldraw:size' };
    const GeoShapeGeoStyle = { id: 'tldraw:geo', values: new Set(['rectangle', 'ellipse', 'triangle', 'diamond', 'star', 'cloud', 'heart']) };
    const swatches = Object.fromEntries(['black', 'grey', 'blue', 'light-blue', 'violet', 'light-violet', 'green', 'light-green', 'yellow', 'orange', 'red', 'light-red', 'white'].map((c) => [c, { solid: '#123456' }]));
    const DefaultColorThemePalette = { lightMode: swatches, darkMode: swatches };

    const getPointerInfo = (e) => {
        e.isKilled = true;
        return {
            point: { x: e.clientX, y: e.clientY, z: e.pressure },
            shiftKey: e.shiftKey, altKey: e.altKey, ctrlKey: e.metaKey || e.ctrlKey,
            pointerId: e.pointerId, button: e.button, isPen: e.pointerType === 'pen',
        };
    };

    const makeEditor = () => {
        const styles = new Map([[DefaultColorStyle, 'black'], [DefaultSizeStyle, 'm'], [GeoShapeGeoStyle, 'rectangle']]);
        let tool = 'select';
        const editor = {
            // tldraw's tool state chart: `draw` has children idle/drawing, and
            // isIn('draw.drawing') is true only while a stroke is being made.
            toolState: 'idle',
            isIn: vi.fn((path) => path === tool || path === `${tool}.${editor.toolState}`),
            getZoomLevel: vi.fn(() => 1),
            // editor.sideEffects.registerBeforeCreateHandler(typeName, handler) => off
            beforeCreate: [],
            beforeCreateOffs: [],
            sideEffects: {
                registerBeforeCreateHandler: vi.fn((typeName, handler) => {
                    editor.beforeCreate.push({ typeName, handler });
                    const off = vi.fn();
                    editor.beforeCreateOffs.push(off);
                    return off;
                }),
            },
            events: [],
            dispatch: vi.fn((info) => { editor.events.push({ ...info, toolAtDispatch: tool }); return editor; }),
            complete: vi.fn(() => editor),
            instance: { isReadonly: false, isPenMode: false },
            getInstanceState: vi.fn(() => editor.instance),
            updateInstanceState: vi.fn((partial) => { editor.instance = { ...editor.instance, ...partial }; return editor; }),
            assetHandlers: {},
            registerExternalAssetHandler: vi.fn((type, fn) => { editor.assetHandlers[type] = fn; return editor; }),
            setCamera: vi.fn(() => editor),
            shapeIds: new Set(),
            getCurrentPageShapeIds: vi.fn(() => editor.shapeIds),
            getCurrentPageBounds: vi.fn(() => (editor.shapeIds.size ? { x: 0, y: 0, w: 900, h: 400 } : undefined)),
            getStyleForNextShape: vi.fn((style) => styles.get(style)),
            setStyleForNextShapes: vi.fn((style, value) => { styles.set(style, value); return editor; }),
            setStyleForSelectedShapes: vi.fn(() => editor),
            unsubscribes: [],
            listeners: [],
            getCurrentToolId: vi.fn(() => tool),
            getCanUndo: vi.fn(() => false),
            getCanRedo: vi.fn(() => true),
            // tldraw's document record: meta is where the sketch keeps its paper.
            document: { id: 'document:document', name: '', meta: {} },
            getDocumentSettings: vi.fn(() => editor.document),
            updateDocumentSettings: vi.fn((settings) => { editor.document = { ...editor.document, ...settings }; return editor; }),
            getCamera: vi.fn(() => ({ x: 0, y: 0, z: 1 })),
            container: null,
            getContainer: vi.fn(() => editor.container || (editor.container = document.createElement('div'))),
            redo: vi.fn(),
            zoomIn: vi.fn(),
            zoomOut: vi.fn(),
            resetZoom: vi.fn(),
            zoomToFit: vi.fn(),
            run: vi.fn((fn) => fn()),
            setCurrentTool: vi.fn((id) => { tool = id; return editor; }),
            undo: vi.fn(),
            updateViewportScreenBounds: vi.fn((b) => {
                // tldraw 2.4 calls screenBounds.equals(...) straight away.
                if (!b || typeof b.equals !== 'function') throw new TypeError('e.equals is not a function');
            }),
            user: {
                getIsDynamicResizeMode: vi.fn(() => false),
                colorScheme: 'light',
                getIsDarkMode: vi.fn(() => editor.user.colorScheme === 'dark'),
                updateUserPreferences: vi.fn((prefs) => {
                    if ('isDarkMode' in prefs) throw new Error('ValidationError: At isDarkMode: Unexpected property');
                    if (prefs.colorScheme) editor.user.colorScheme = prefs.colorScheme;
                }),
            },
            // Like tldraw 2.4's store: listen(fn, { scope, source }) filters
            // what reaches fn (`editor.emit` delivers an entry the way the
            // store's history flush would); changes made inside
            // mergeRemoteChanges are 'remote'.
            listenerFilters: [],
            remote: false,
            emit: (entry) => {
                const e = { source: 'user', changes: { added: {}, updated: {}, removed: {} }, ...entry };
                editor.listeners.forEach((fn, i) => {
                    const f = editor.listenerFilters[i] || {};
                    if (f.source && f.source !== 'all' && f.source !== e.source) return;
                    const ids = Object.keys({ ...e.changes.added, ...e.changes.updated, ...e.changes.removed });
                    const docIds = ids.filter((id) => !/^(camera|instance|pointer|instance_page_state):/.test(id));
                    if (f.scope === 'document' && ids.length && !docIds.length) return;
                    if (f.scope === 'session' && ids.length === docIds.length) return;
                    fn(e);
                });
            },
            store: {
                listen: vi.fn((fn, filters) => {
                    editor.listeners.push(fn);
                    editor.listenerFilters.push(filters);
                    const off = vi.fn();
                    editor.unsubscribes.push(off);
                    return off;
                }),
                // tldraw 2.4.6: Store.getSnapshot is deprecated (it warns on
                // every call); getStoreSnapshot is the same body.
                getSnapshot: vi.fn(() => { throw new Error('[tldraw] `Store.getSnapshot` is deprecated'); }),
                getStoreSnapshot: vi.fn(() => ({ store: {}, schema: {} })),
                loadSnapshot: vi.fn(() => { throw new Error('[tldraw] `Store.loadSnapshot` is deprecated'); }),
                mergeRemoteChanges: vi.fn((fn) => { editor.remote = true; try { fn(); } finally { editor.remote = false; } }),
            },
            pageShapes: [],
            isDisposed: false,
            getCurrentPageShapesSorted: vi.fn(() => editor.pageShapes),
            getShapePageBounds: vi.fn((shape) => ({ x: shape.x, y: shape.y, w: shape.props?.w ?? 1, h: shape.props?.h ?? 1 })),
            // The camera: session state, not the document.
            zoomToBounds: vi.fn(() => editor),
        };
        return editor;
    };

    function Tldraw({ onMount, options, components, children, ...rest }) {
        tl.renders.push({ options, components, props: rest });
        // Like tldraw: the editor is rebuilt, and onMount runs again, whenever
        // options or components change identity. `tl.rebuild()` forces one,
        // for the no-stacking tests (the layout no longer swaps components).
        const [generation, setGeneration] = React.useState(0);
        tl.rebuild = () => setGeneration((g) => g + 1);
        const editor = React.useMemo(() => {
            const e = makeEditor();
            tl.editors.push(e);
            return e;
        }, [options, components, generation]); // eslint-disable-line react-hooks/exhaustive-deps
        React.useEffect(() => { onMount?.(editor); }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps
        // tldraw's canvas handlers, as in useCanvasEvents.ts.
        const onPointerDown = (e) => {
            if (e.nativeEvent.isKilled) return;
            if (e.button === 2) {
                editor.dispatch({ type: 'pointer', target: 'canvas', name: 'right_click', ...getPointerInfo(e.nativeEvent) });
                return;
            }
            if (e.button !== 0 && e.button !== 1 && e.button !== 5) return;
            editor.dispatch({ type: 'pointer', target: 'canvas', name: 'pointer_down', ...getPointerInfo(e.nativeEvent) });
        };
        const onPointerUp = (e) => {
            if (e.nativeEvent.isKilled) return;
            if (e.button !== 0 && e.button !== 1 && e.button !== 2 && e.button !== 5) return;
            editor.dispatch({ type: 'pointer', target: 'canvas', name: 'pointer_up', ...getPointerInfo(e.nativeEvent) });
        };
        // Radix's ContextMenu.Trigger, which wraps tldraw's canvas: it opens
        // on contextmenu, and on a 700ms touch or PEN long-press started by
        // pointerdown (skipped if the event was defaultPrevented, as Radix's
        // composeEventHandlers does). It does NOT look at tldraw's isKilled.
        const onContextMenu = (e) => { tl.contextMenus.push(e.nativeEvent); e.preventDefault(); };
        const radixPointerDown = (e) => {
            if (e.defaultPrevented) return;
            if (e.pointerType === 'touch' || e.pointerType === 'pen') tl.longPresses.push(e.nativeEvent);
        };
        return (
            <EditorContext.Provider value={editor}>
                <div data-testid="tldraw-mock" className="tl-container">
                    <div data-testid="tl-canvas" className="tl-canvas" onPointerDown={(e) => { radixPointerDown(e); onPointerDown(e); }} onPointerUp={onPointerUp} onContextMenu={onContextMenu}>
                        {/* tldraw renders OnTheCanvas inside the camera-transformed shape layer. */}
                        {components?.OnTheCanvas ? <div className="tl-html-layer tl-shapes"><components.OnTheCanvas /></div> : null}
                    </div>
                    {children}
                </div>
            </EditorContext.Provider>
        );
    }

    const useEditor = () => {
        const editor = React.useContext(EditorContext);
        if (!editor) throw new Error('useEditor must be used inside of the <Tldraw /> or <TldrawEditor /> components');
        return editor;
    };

    // tldraw's useTools(): tool items keyed by id, each with onSelect(source).
    // Like tldraw it needs the UI context, which <Tldraw>'s children are in.
    tl.insertMedia = vi.fn();
    const useTools = () => {
        const editor = useEditor();
        const item = (id, run) => ({ id, onSelect: vi.fn(() => (run ? run() : editor.setCurrentTool(id))) });
        const ids = ['select', 'hand', 'eraser', 'draw', 'arrow', 'line', 'frame', 'text', 'note', 'laser', 'embed', 'highlight'];
        return Object.fromEntries([
            ...ids.map((id) => [id, item(id)]),
            ['asset', item('asset', () => tl.insertMedia())],
            ...[...GeoShapeGeoStyle.values].map((id) => [id, item(id, () => editor.run(() => {
                editor.setStyleForNextShapes(GeoShapeGeoStyle, id);
                editor.setCurrentTool('geo');
            }))]),
        ]);
    };

    // tldraw's loadSnapshot(store, snapshot). Like tldraw: it puts the
    // snapshot's shape records on the page (sorted by index), where the camera
    // can find them. tl.loads records whether it ran as a remote change.
    const loadSnapshot = vi.fn((store, snap) => {
        const editor = tl.editors.find((e) => e.store === store);
        if (!snap || !('store' in snap)) throw new Error('Failed to migrate store snapshot');
        tl.loads.push({ remote: editor?.remote });
        editor.pageShapes = Object.values(snap?.store || {})
            .filter((r) => r?.typeName === 'shape')
            .sort((a, b) => String(a.index).localeCompare(String(b.index)));
        editor.shapeIds = new Set(editor.pageShapes.map((r) => r.id));
    });
    tl.loadSnapshot = loadSnapshot;
    const AssetRecordType = { createId: () => `asset:${Math.random().toString(36).slice(2)}`, create: (r) => r };

    // tldraw's exportToBlob: ({ editor, ids, format, opts }) => Promise<Blob>.
    tl.exportToBlob = vi.fn(async ({ ids }) => {
        if (!ids?.length) throw new Error('Could not construct SVG.');
        return new Blob(['raw-png'], { type: 'image/png' });
    });
    const exportToBlob = (...args) => tl.exportToBlob(...args);

    return { Tldraw, useEditor, useTools, useValue: (_name, fn) => fn(), Box, DefaultColorStyle, DefaultSizeStyle, GeoShapeGeoStyle, DefaultColorThemePalette, exportToBlob, getPointerInfo, loadSnapshot, AssetRecordType };
});

const observers = [];
global.ResizeObserver = class ResizeObserver {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe() { }
    unobserve() { }
    disconnect() { }
};

const setViewport = (phone) => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({
        // A phone matches max-width queries; a tablet or desktop matches the
        // toolbar's "(min-width: 720px)".
        matches: phone ? /max-width/.test(query) : /min-width/.test(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
    }));
};

// MUI popovers and transitions: seconds per test on a busy runner.
vi.setConfig({ testTimeout: 20000 });

describe('HandwrittenEditor', () => {
    let setContent;
    const realMatchMedia = window.matchMedia;

    beforeEach(() => {
        setContent = vi.fn();
        tl.renders.length = 0;
        tl.editors.length = 0;
        tl.contextMenus.length = 0;
        tl.longPresses.length = 0;
        tl.loads.length = 0;
        tl.exportToBlob?.mockClear();
        localStorage.clear();
        observers.length = 0;
        setViewport(false);
    });
    afterEach(() => { window.matchMedia = realMatchMedia; });

    it('renders on desktop without the editor failing', async () => {
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        expect(await screen.findByTestId('tldraw-mock')).toBeInTheDocument();
        expect(screen.queryByText(/failed to load/i)).not.toBeInTheDocument();
    });

    it('full screen is the editor\'s own mode: the sketch covers the viewport, and the browser dropping its fullscreen does not end it', async () => {
        // A tablet drops browser fullscreen on rotation, sleep, the clock (hooks/useStickyFullscreen.js).
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        fireEvent.click(await screen.findByRole('button', { name: 'Fullscreen' }));
        const exit = await screen.findByRole('button', { name: 'Exit fullscreen' });
        const container = exit.closest('[data-fullscreen]');
        expect(container).toHaveAttribute('data-fullscreen', 'true');
        expect(getComputedStyle(container).position).toBe('fixed');
        act(() => { document.dispatchEvent(new Event('fullscreenchange')); });
        expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeInTheDocument();
        expect(container).toHaveAttribute('data-fullscreen', 'true');
        fireEvent.click(screen.getByRole('button', { name: 'Exit fullscreen' }));
        expect(await screen.findByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
        expect(container).toHaveAttribute('data-fullscreen', 'false');
        expect(getComputedStyle(container).position).toBe('absolute');
    });

    it.each([['a phone', true], ['a tablet or desktop', false]])('on %s, renders our drawing toolbar inside <Tldraw> (it calls useEditor) and hides tldraw\'s own', async (_, phone) => {
        // One toolbar at every size since 2026-11-14 (Chef preferred the phone's).
        setViewport(phone);
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        expect(await screen.findByRole('button', { name: 'Write' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pen colour and size' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
        expect(screen.queryByText(/failed to load/i)).not.toBeInTheDocument();
        const { components } = tl.renders.at(-1);
        expect(components).toMatchObject({ Toolbar: null, StylePanel: null, NavigationPanel: null });
    });

    describe('the toolbar on a tablet or desktop: every tool, one bar', () => {
        const names = (bar) => within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label'));

        it('carries every tool; a phone keeps the short bar', async () => {
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const bars = await screen.findAllByRole('toolbar', { name: 'Drawing tools' });
            expect(bars).toHaveLength(1);
            await screen.findByRole('button', { name: 'Select' });
            expect(names(bars[0])).toEqual([
                'Select', 'Move', 'Write', 'Highlighter', 'Eraser', 'Shapes', 'Text', 'Sticky note', 'Insert image',
                'Pen colour and size', 'Paper', 'Undo', 'Redo', 'Zoom, 100%', 'More', 'Fullscreen',
            ]);
        });

        it('on a phone, the short bar: Move, Write, Eraser, Pen, Paper, Undo, More, Fullscreen (D2)', async () => {
            setViewport(true);
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const bar = await screen.findByRole('toolbar', { name: 'Drawing tools' });
            expect(names(bar)).toEqual(['Move', 'Write', 'Eraser', 'Pen colour and size', 'Paper', 'Undo', 'More', 'Fullscreen']);
        });

        it("tools go through tldraw's own tool actions", async () => {
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            await user.click(await screen.findByRole('button', { name: 'Eraser' }));
            expect(editor.setCurrentTool).toHaveBeenLastCalledWith('eraser');
            await user.click(screen.getByRole('button', { name: 'Highlighter' }));
            expect(editor.setCurrentTool).toHaveBeenLastCalledWith('highlight');
            await user.click(screen.getByRole('button', { name: 'Insert image' }));
            expect(tl.insertMedia).toHaveBeenCalledTimes(1);
            await user.click(screen.getByRole('button', { name: 'Redo' }));
            expect(editor.redo).toHaveBeenCalledTimes(1);
        });

        it('Shapes opens the shape family; picking one sets the geo style and closes the menu', async () => {
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            await user.click(await screen.findByRole('button', { name: 'Shapes' }));
            const menu = await screen.findByRole('dialog', { name: 'Shapes' });
            await user.click(within(menu).getByRole('button', { name: 'Ellipse' }));
            expect(editor.setStyleForNextShapes).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'tldraw:geo' }), 'ellipse');
            expect(editor.setCurrentTool).toHaveBeenLastCalledWith('geo');
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Shapes' })).not.toBeInTheDocument());
            await user.click(screen.getByRole('button', { name: 'Shapes' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'Shapes' })).getByRole('button', { name: 'Arrow' }));
            expect(editor.setCurrentTool).toHaveBeenLastCalledWith('arrow');
        }); // two menus open and close (MUI transitions): ~4 s alone, more on a busy runner

        it('Zoom opens zoom in, out, 100% and fit', async () => {
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            await user.click(await screen.findByRole('button', { name: 'Zoom, 100%' }));
            const menu = await screen.findByRole('dialog', { name: 'Zoom, 100%' });
            await user.click(within(menu).getByRole('button', { name: 'Zoom in' }));
            await user.click(within(menu).getByRole('button', { name: 'Zoom out' }));
            await user.click(within(menu).getByRole('button', { name: 'Zoom to fit' }));
            expect(editor.zoomIn).toHaveBeenCalledTimes(1);
            expect(editor.zoomOut).toHaveBeenCalledTimes(1);
            expect(editor.zoomToFit).toHaveBeenCalledTimes(1);
        });
    });

    it('reports ink edits to automatic transcription — strokes only, never the camera or a load', async () => {
        const onInkEdit = vi.fn();
        render(<HandwrittenEditor content="" setContent={setContent} onInkEdit={onInkEdit} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        const editor = tl.editors.at(-1);
        act(() => editor.emit({ changes: { added: {}, updated: { 'camera:page:page': [{}, {}] }, removed: {} } }));
        expect(onInkEdit).not.toHaveBeenCalled();
        act(() => editor.emit({ changes: { added: { 'shape:a': {} }, updated: {}, removed: {} } }));
        expect(onInkEdit).toHaveBeenCalledTimes(1);
        // Saving still happens: the debounce serialises the store, once.
        await waitFor(() => expect(editor.store.getStoreSnapshot).toHaveBeenCalledTimes(1));
    });

    describe('paper', () => {
        afterEach(() => localStorage.removeItem('notegeek:sketchPaper'));

        it("a sketch that never chose uses this device's last paper: tldraw goes light, the ground is the paper", async () => {
            localStorage.setItem('notegeek:sketchPaper', JSON.stringify({ color: 'warm', pattern: 'lined' }));
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            await waitFor(() => expect(editor.user.updateUserPreferences).toHaveBeenLastCalledWith({ colorScheme: 'light' }));
            expect(editor.getContainer().style.getPropertyValue('--color-background')).toBe('#f4eedf');
            // Nothing is written to the sketch until someone picks.
            expect(editor.updateDocumentSettings).not.toHaveBeenCalled();
        });

        it('picking paper saves it on the sketch and makes it the device default', async () => {
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            await user.click(await screen.findByRole('button', { name: 'Paper' }));
            const menu = await screen.findByRole('dialog', { name: 'Paper' });
            await user.click(within(menu).getByRole('button', { name: 'Paper: Engineering green' }));
            await user.click(within(menu).getByRole('button', { name: 'Lines: Graph' }));
            expect(editor.getDocumentSettings().meta).toEqual({ paperColor: 'green', paperPattern: 'graph' });
            expect(JSON.parse(localStorage.getItem('notegeek:sketchPaper'))).toEqual({ color: 'green', pattern: 'graph' });
        });

        it("the sketch's own paper wins over the device's", async () => {
            localStorage.setItem('notegeek:sketchPaper', JSON.stringify({ color: 'warm', pattern: 'lined' }));
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            editor.document = { ...editor.document, meta: { paperColor: 'grey', paperPattern: 'dots' } };
            await user.click(await screen.findByRole('button', { name: 'Paper' }));
            const menu = await screen.findByRole('dialog', { name: 'Paper' });
            expect(within(menu).getByRole('button', { name: 'Paper: Soft grey' })).toHaveAttribute('aria-pressed', 'true');
            expect(within(menu).getByRole('button', { name: 'Lines: Dot grid' })).toHaveAttribute('aria-pressed', 'true');
        });

        // Template sheets (DOCS/TEMPLATES_SPEC.md T1–T8). The model, the
        // paper and the menu are in paperTemplate.test.jsx; these are the
        // editor's own part: the toolbar reaches it, the lock guard, what
        // counts as ink, and the first view.
        const SHEET = { id: 'shape:paper-template', type: 'image', x: 0, y: 0, isLocked: true, meta: { paperTemplate: 'schedule' }, props: { w: 1000, h: 1400 } };
        const withSheets = (editor) => {
            editor.shapes = new Map();
            editor.assets = new Map();
            editor.getShape = (id) => editor.shapes.get(id);
            editor.getAsset = (id) => editor.assets.get(id);
            editor.batch = (fn) => fn();
            editor.mark = vi.fn();
            editor.createAssets = (list) => list.forEach((a) => editor.assets.set(a.id, a));
            editor.createShapes = (list) => list.forEach((s) => { editor.shapes.set(s.id, { isLocked: false, ...s }); editor.shapeIds.add(s.id); });
            editor.updateShapes = (list) => list.forEach((p) => editor.shapes.set(p.id, { ...editor.shapes.get(p.id), ...p }));
            editor.deleteShapes = (ids) => ids.forEach((id) => { editor.shapes.delete(id); editor.shapeIds.delete(id); });
            editor.sendToBack = vi.fn();
            editor.getShapePageBounds = (s) => ({ x: s.x, y: s.y, w: s.props.w, h: s.props.h });
            editor.getViewportPageBounds = () => ({ x: 0, y: 0, w: 800, h: 1000 });
            return editor;
        };

        it('a new sketch has no template, and nothing is written until one is picked', async () => {
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            await user.click(await screen.findByRole('button', { name: 'Paper' }));
            const menu = await screen.findByRole('dialog', { name: 'Paper' });
            expect(within(menu).getByRole('button', { name: 'Template: None' })).toHaveAttribute('aria-pressed', 'true');
            expect(editor.updateDocumentSettings).not.toHaveBeenCalled();
            expect(editor.getDocumentSettings().meta).toEqual({});
        });

        it('a template picked from the Paper menu is printed into the drawing; the paper and the device default are untouched', async () => {
            localStorage.setItem('notegeek:sketchPaper', JSON.stringify({ color: 'warm', pattern: 'lined' }));
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const editor = withSheets(tl.editors.at(-1));
            editor.getViewportScreenBounds = vi.fn(() => ({ x: 0, y: 0, w: 800, h: 1000 }));
            await user.click(await screen.findByRole('button', { name: 'Paper' }));
            const menu = await screen.findByRole('dialog', { name: 'Paper' });
            await user.click(within(menu).getByRole('button', { name: 'Template: Meeting' }));
            expect(editor.shapes.get('shape:paper-template')).toMatchObject({ type: 'image', isLocked: true, x: 0, y: 0, meta: { paperTemplate: 'meeting' } });
            expect(editor.getDocumentSettings().meta).toEqual({});
            expect(JSON.parse(localStorage.getItem('notegeek:sketchPaper'))).toEqual({ color: 'warm', pattern: 'lined' });
            // The camera goes to the sheet: its full width, from the top.
            expect(editor.zoomToBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, w: 1000, h: 1250 }, { targetZoom: 1, inset: 16 });
        });

        it('a sheet alone is not ink: there is nothing to transcribe on a blank form', async () => {
            const sketchApiRef = { current: null };
            render(<HandwrittenEditor content="" setContent={setContent} sketchApiRef={sketchApiRef} />, { wrapper: AllProviders });
            const editor = withSheets(tl.editors.at(-1));
            await waitFor(() => expect(sketchApiRef.current).not.toBeNull());
            expect(sketchApiRef.current.hasShapes()).toBe(false);
            editor.createShapes([SHEET]);
            expect(sketchApiRef.current.hasShapes()).toBe(false);
            editor.createShapes([{ id: 'shape:ink', type: 'draw' }]);
            expect(sketchApiRef.current.hasShapes()).toBe(true);
        });

        it('a saved sketch with a sheet opens on it; one without opens as before', async () => {
            const saved = JSON.stringify({ store: { 'shape:a': { id: 'shape:a', typeName: 'shape', type: 'draw', index: 'a1', x: 0, y: 0 } }, schema: {} });
            render(<HandwrittenEditor content={saved} setContent={setContent} />, { wrapper: AllProviders });
            const editor = withSheets(tl.editors.at(-1));
            editor.shapes.set(SHEET.id, SHEET);
            editor.getCurrentPageShapesSorted = () => [SHEET, { id: 'shape:a', type: 'draw' }];
            editor.getViewportScreenBounds = vi.fn(() => ({ x: 0, y: 0, w: 390, h: 600 }));
            const container = screen.getByTestId('tldraw-mock').parentElement;
            container.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 600, right: 390, bottom: 600 });
            await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalled(), { timeout: 2000 });
            // The sheet, not "the first photo" (a sheet is an image shape, but not a photographed page).
            expect(editor.zoomToBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, w: 1000, h: 1400 }, { targetZoom: 1, inset: 16 });
            // The first view is the camera's business: the sketch is not touched.
            expect(editor.updateDocumentSettings).not.toHaveBeenCalled();
            expect(setContent).not.toHaveBeenCalled();
        });

        it('a sketch that only has last night\'s template id in its paper meta opens as a plain sketch does, and is not rewritten', async () => {
            const saved = JSON.stringify({ store: { 'shape:a': { id: 'shape:a', typeName: 'shape', type: 'draw', index: 'a1', x: 0, y: 0 } }, schema: {} });
            render(<HandwrittenEditor content={saved} setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            editor.document = { ...editor.document, meta: { paperTemplate: 'schedule' } };
            const container = screen.getByTestId('tldraw-mock').parentElement;
            container.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 600, right: 390, bottom: 600 });
            await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalled(), { timeout: 2000 });
            // The ink's own bounds, as for any sketch (review 2.11).
            expect(editor.zoomToBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, w: 900, h: 400 }, { targetZoom: 1, inset: 32 });
            expect(editor.updateDocumentSettings).not.toHaveBeenCalled();
            expect(editor.getDocumentSettings().meta).toEqual({ paperTemplate: 'schedule' });
        });
    });

    it('a read-only sketch has no drawing toolbar', async () => {
        render(<HandwrittenEditor content="" setContent={setContent} readOnly />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        expect(screen.queryByRole('button', { name: 'Write' })).not.toBeInTheDocument();
    });

    it('a read-only sketch puts the editor itself in read-only mode, on the hand tool, and never saves', async () => {
        // <Tldraw> has no readOnly prop in tldraw 2.4; read-only is instance state.
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            render(<HandwrittenEditor content="" setContent={setContent} readOnly />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            expect(editor.instance.isReadonly).toBe(true);
            expect(editor.setCurrentTool).toHaveBeenLastCalledWith('hand');
            expect(tl.renders.at(-1).props.readOnly).toBeUndefined();
            // No document listener: nothing the reader does can schedule a save.
            expect(editor.listeners).toHaveLength(1); // the camera only
            await act(async () => { vi.advanceTimersByTime(5000); });
            expect(setContent).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('a writable sketch is not read-only, and the state follows the prop both ways', async () => {
        const { rerender } = render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        expect(tl.editors.at(-1).instance.isReadonly).toBe(false);
        rerender(<HandwrittenEditor content="" setContent={setContent} readOnly />);
        await waitFor(() => expect(tl.editors.at(-1).instance.isReadonly).toBe(true));
        rerender(<HandwrittenEditor content="" setContent={setContent} />);
        await waitFor(() => expect(tl.editors.at(-1).instance.isReadonly).toBe(false));
        expect(tl.editors.at(-1).listeners).toHaveLength(2); // saving + camera again
    });

    describe('a stored body that cannot be read is not a blank page', () => {
        const SNAP = JSON.stringify({ store: { 'shape:a': { id: 'shape:a', typeName: 'shape', type: 'draw', index: 'a1', x: 0, y: 0 } }, schema: {} });
        const bodies = [
            ['invalid JSON', 'this is not json'],
            ['a truncated body', SNAP.slice(0, SNAP.length - 12)],
            ['{}', '{}'],
        ];

        const expectLocked = async (onLoadError) => {
            const editor = tl.editors.at(-1);
            expect(await screen.findByTestId('sketch-unreadable')).toBeInTheDocument();
            expect(editor.instance.isReadonly).toBe(true);
            expect(onLoadError).toHaveBeenCalledTimes(1);
            // No document listener: a change cannot schedule a save...
            expect(editor.listeners).toHaveLength(1); // the camera only
            editor.emit({ changes: { added: { 'shape:x': { id: 'shape:x' } }, updated: {}, removed: {} } });
            await new Promise((r) => { setTimeout(r, 700); });
            expect(setContent).not.toHaveBeenCalled();
            expect(screen.queryByRole('button', { name: 'Write' })).not.toBeInTheDocument();
        };

        it.each(bodies)('%s: the editor is locked, says so, tells its owner, and never saves', async (_, body) => {
            const onLoadError = vi.fn();
            render(<HandwrittenEditor content={body} setContent={setContent} onLoadError={onLoadError} />, { wrapper: AllProviders });
            await expectLocked(onLoadError);
        });

        it('a snapshot tldraw itself rejects is the same', async () => {
            tl.loadSnapshot.mockImplementationOnce(() => { throw new Error('migration failed'); });
            const onLoadError = vi.fn();
            render(<HandwrittenEditor content={SNAP} setContent={setContent} onLoadError={onLoadError} />, { wrapper: AllProviders });
            await expectLocked(onLoadError);
        });

        it('its API refuses to export or flush, and says the load failed (the background reader relies on it)', async () => {
            const sketchApiRef = { current: null };
            render(<HandwrittenEditor content="{}" setContent={setContent} readOnly sketchApiRef={sketchApiRef} />, { wrapper: AllProviders });
            await screen.findByTestId('sketch-unreadable');
            expect(sketchApiRef.current.loadFailed()).toBe(true);
            await expect(sketchApiRef.current.exportPng()).rejects.toThrow(/could not be read/);
            await expect(sketchApiRef.current.exportForPrint()).rejects.toThrow(/could not be read/);
            expect(sketchApiRef.current.flush()).toBeNull();
        });

        it('an empty stored body is a note with no writing yet, not a failure', async () => {
            const onLoadError = vi.fn();
            render(<HandwrittenEditor content="" setContent={setContent} onLoadError={onLoadError} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            expect(screen.queryByTestId('sketch-unreadable')).not.toBeInTheDocument();
            expect(onLoadError).not.toHaveBeenCalled();
            expect(tl.editors.at(-1).instance.isReadonly).toBe(false);
        });

        it('a readable body opens as before (writable, saving)', async () => {
            const onLoadError = vi.fn();
            render(<HandwrittenEditor content={SNAP} setContent={setContent} onLoadError={onLoadError} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            expect(onLoadError).not.toHaveBeenCalled();
            expect(tl.editors.at(-1).instance.isReadonly).toBe(false);
            expect(tl.editors.at(-1).listeners).toHaveLength(2);
        });
    });

    it('keeps <Tldraw> options and components stable across re-renders, so the editor is built once', async () => {
        const { rerender } = render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        rerender(<HandwrittenEditor content="" setContent={setContent} />);
        rerender(<HandwrittenEditor content="" setContent={setContent} />);
        expect(tl.renders.length).toBeGreaterThanOrEqual(3);
        expect(new Set(tl.renders.map((r) => r.options)).size).toBe(1);
        expect(new Set(tl.renders.map((r) => r.components)).size).toBe(1);
        expect(tl.editors).toHaveLength(1);
    });

    it('drops the previous store listener when onMount runs again', async () => {
        // tldraw can rebuild its editor (a new options/components identity),
        // and then runs onMount again on the new one.
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        await act(async () => { tl.rebuild(); });
        expect(tl.editors.length).toBeGreaterThanOrEqual(2);
        expect(tl.editors[0].unsubscribes[0]).toHaveBeenCalledTimes(1);
        const live = tl.editors.flatMap((e) => e.unsubscribes).filter((off) => off.mock.calls.length === 0);
        // One document listener (saving) and one session listener (the camera).
        expect(live).toHaveLength(2);
        expect(live.every((off) => tl.editors.at(-1).unsubscribes.includes(off))).toBe(true);
    });

    it('sets the colour scheme with colorScheme, not the retired isDarkMode', async () => {
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        const calls = tl.editors[0].user.updateUserPreferences.mock.calls.map(([p]) => p);
        expect(calls.length).toBeGreaterThan(0);
        for (const prefs of calls) {
            expect(prefs).not.toHaveProperty('isDarkMode');
            expect(['light', 'dark']).toContain(prefs.colorScheme);
        }
    });

    it('passes the viewport a Box, not the container element', async () => {
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        // The same updateBounds runs on window scroll (the ResizeObserver path
        // defers it to requestAnimationFrame).
        act(() => { window.dispatchEvent(new Event('scroll')); });
        const bounds = tl.editors[0].updateViewportScreenBounds;
        expect(bounds).toHaveBeenCalled();
        expect(bounds).toHaveReturned();
        expect(typeof bounds.mock.calls[0][0].equals).toBe('function');
    });

    it('starts with a small pen', async () => {
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        expect(tl.editors[0].setStyleForNextShapes).toHaveBeenCalledWith(DefaultSizeStyle, 's');
    });

    it('on a phone, the pen button offers colour and size, and applies them to new and selected strokes', async () => {
        setViewport(true);
        const user = userEvent.setup();
        render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
        await user.click(await screen.findByRole('button', { name: 'Pen colour and size' }));
        expect(await screen.findByRole('dialog', { name: 'Pen colour and size' })).toBeInTheDocument();
        const editor = tl.editors.at(-1);

        await user.click(screen.getByRole('button', { name: 'Colour: blue' }));
        expect(editor.setStyleForNextShapes).toHaveBeenCalledWith(DefaultColorStyle, 'blue');
        expect(editor.setStyleForSelectedShapes).toHaveBeenCalledWith(DefaultColorStyle, 'blue');

        await user.click(screen.getByRole('button', { name: 'Size: Large' }));
        expect(editor.setStyleForNextShapes).toHaveBeenCalledWith(DefaultSizeStyle, 'l');
        expect(editor.setStyleForSelectedShapes).toHaveBeenCalledWith(DefaultSizeStyle, 'l');
        // White is left out: it would be invisible on the page.
        expect(screen.queryByRole('button', { name: 'Colour: white' })).not.toBeInTheDocument();
    });

    it('saves a drawing: a store change reaches setContent', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            editor.store.getStoreSnapshot.mockReturnValue({ store: { 'shape:1': { typeName: 'shape' } }, schema: {} });
            act(() => { editor.emit({ changes: { added: { 'shape:1': {} }, updated: {}, removed: {} } }); });
            await act(async () => { vi.advanceTimersByTime(1000); });
            expect(setContent).toHaveBeenCalledWith(expect.stringContaining('shape:1'));
        } finally {
            vi.useRealTimers();
        }
    });

    describe('the S Pen side button scrolls; an eraser end erases', () => {
        const fire = (type, { pointerType = 'pen', button = 0, buttons = 0, pointerId = 7 } = {}) => {
            const canvas = screen.getByTestId('tl-canvas');
            const e = new PointerEvent(type, { pointerType, button, buttons, pointerId, bubbles: true, cancelable: true, clientX: 10, clientY: 20 });
            act(() => { canvas.dispatchEvent(e); });
            return e;
        };
        const mount = async () => {
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            editor.events.length = 0;
            editor.setCurrentTool.mockClear();
            return editor;
        };

        it('the side button (button 2) erases for that press, then puts the pen back (Chef, 2026-11-14)', async () => {
            const editor = await mount();
            expect(editor.getCurrentToolId()).toBe('draw');

            fire('pointerdown', { button: 2, buttons: 2 });
            expect(editor.getCurrentToolId()).toBe('eraser');
            // tldraw saw a primary press while the eraser was the tool, and
            // never a right_click.
            expect(editor.events.map((ev) => ev.name)).toEqual(['pointer_down']);
            expect(editor.events[0]).toMatchObject({ button: 0, isPen: true, toolAtDispatch: 'eraser' });

            fire('pointerup', { button: 2, buttons: 0 });
            expect(editor.events.map((ev) => ev.name)).toEqual(['pointer_down', 'pointer_up']);
            expect(editor.events[1].toolAtDispatch).toBe('eraser');
            expect(editor.getCurrentToolId()).toBe('draw');
        });

        it('button 2 alone, or the barrel bit alone (tip down with the button held), both erase', async () => {
            const editor = await mount();
            fire('pointerdown', { button: 2, buttons: 0 });
            expect(editor.getCurrentToolId()).toBe('eraser');
            fire('pointerup', { button: 2 });
            expect(editor.getCurrentToolId()).toBe('draw');

            fire('pointerdown', { button: 0, buttons: 3 });
            expect(editor.getCurrentToolId()).toBe('eraser');
            fire('pointerup', { button: 0 });
            expect(editor.getCurrentToolId()).toBe('draw');
        });

        it('a second button (reported as the middle button) scrolls with the hand tool while held', async () => {
            const editor = await mount();
            fire('pointerdown', { button: 1, buttons: 4 });
            expect(editor.getCurrentToolId()).toBe('hand');
            expect(editor.events[0]).toMatchObject({ button: 0, isPen: true, toolAtDispatch: 'hand' });
            fire('pointerup', { button: 1, buttons: 0 });
            expect(editor.getCurrentToolId()).toBe('draw');

            fire('pointerdown', { button: 0, buttons: 5 });
            expect(editor.getCurrentToolId()).toBe('hand');
            fire('pointerup', { button: 0 });
            expect(editor.getCurrentToolId()).toBe('draw');
        });

        it("the barrel press never starts Radix's long-press menu timer; a plain pen stroke still reaches it", async () => {
            await mount();
            fire('pointerdown', { button: 2, buttons: 2 });
            fire('pointerup', { button: 2 });
            expect(tl.longPresses).toHaveLength(0);
            fire('pointerdown', { button: 0, buttons: 1, pointerId: 8 });
            expect(tl.longPresses).toHaveLength(1);
        });

        it('buttons & 32 (an eraser end) still erases, and restores on pointercancel too', async () => {
            const editor = await mount();
            fire('pointerdown', { button: 0, buttons: 32 });
            expect(editor.getCurrentToolId()).toBe('eraser');
            fire('pointercancel', { button: -1, buttons: 0 });
            expect(editor.getCurrentToolId()).toBe('draw');
            expect(editor.events.map((ev) => ev.name)).toEqual(['pointer_down', 'pointer_up']);
        });

        it('restores whatever tool was in use, not always the pen', async () => {
            const editor = await mount();
            act(() => { editor.setCurrentTool('select'); });
            fire('pointerdown', { button: 2, buttons: 2 });
            fire('pointerup', { button: 2 });
            expect(editor.getCurrentToolId()).toBe('select');
        });

        it('a pen lifted outside the sketch still ends the erase (review 2.11)', async () => {
            const editor = await mount();
            fire('pointerdown', { button: 2, buttons: 2, pointerId: 7 });
            expect(editor.getCurrentToolId()).toBe('eraser');
            // The lift happens over the page chrome, outside the container.
            act(() => { document.body.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'pen', button: 2, pointerId: 7, bubbles: true })); });
            expect(editor.getCurrentToolId()).toBe('draw');
        });

        it('only the pressing pointer ends it', async () => {
            const editor = await mount();
            fire('pointerdown', { button: 2, buttons: 2, pointerId: 7 });
            fire('pointerup', { pointerType: 'touch', pointerId: 9 });
            expect(editor.getCurrentToolId()).toBe('eraser');
            fire('pointerup', { button: 2, pointerId: 7 });
            expect(editor.getCurrentToolId()).toBe('draw');
        });

        it('a plain pen stroke is untouched', async () => {
            const editor = await mount();
            fire('pointerdown', { button: 0, buttons: 1 });
            expect(editor.setCurrentTool).not.toHaveBeenCalled();
            expect(editor.events.map((ev) => ev.name)).toEqual(['pointer_down']);
            expect(editor.events[0].toolAtDispatch).toBe('draw');
        });

        it('a mouse right-click is untouched, and still opens the context menu', async () => {
            const editor = await mount();
            fire('pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 });
            expect(editor.setCurrentTool).not.toHaveBeenCalled();
            expect(editor.events.map((ev) => ev.name)).toEqual(['right_click']);
            fire('pointerup', { pointerType: 'mouse', button: 2 });
            const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            act(() => { screen.getByTestId('tl-canvas').dispatchEvent(menu); });
            expect(tl.contextMenus).toHaveLength(1);
        });

        it('a pen never opens the context menu', async () => {
            await mount();
            fire('pointerdown', { button: 2, buttons: 2 });
            const menu = new PointerEvent('contextmenu', { pointerType: 'pen', bubbles: true, cancelable: true });
            act(() => { screen.getByTestId('tl-canvas').dispatchEvent(menu); });
            fire('pointerup', { button: 2 });
            // Some browsers send contextmenu as a plain MouseEvent after the press.
            const plain = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            act(() => { screen.getByTestId('tl-canvas').dispatchEvent(plain); });
            expect(tl.contextMenus).toHaveLength(0);
            expect(menu.defaultPrevented).toBe(true);
            expect(plain.defaultPrevented).toBe(true);
        });

        it('is off in a read-only sketch', async () => {
            render(<HandwrittenEditor content="" setContent={setContent} readOnly />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            editor.setCurrentTool.mockClear();
            fire('pointerdown', { button: 2, buttons: 2 });
            expect(editor.setCurrentTool).not.toHaveBeenCalledWith('eraser');
        });
    });

    describe('exporting the page for "Convert handwriting to text"', () => {
        const mountWithApi = async () => {
            const api = { current: null };
            render(<HandwrittenEditor content="" setContent={setContent} sketchApiRef={api} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            return { api, editor: tl.editors.at(-1) };
        };

        it('hands the page an export API once tldraw mounts, and takes it back on unmount', async () => {
            const api = { current: null };
            const { unmount } = render(<HandwrittenEditor content="" setContent={setContent} sketchApiRef={api} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            expect(typeof api.current.exportPng).toBe('function');
            expect(api.current.hasShapes()).toBe(false);
            unmount();
            expect(api.current).toBeNull();
        });

        it("uses tldraw's exportToBlob on every shape of the page, then flattens onto white within 2000px", async () => {
            const { api, editor } = await mountWithApi();
            editor.shapeIds = new Set(['shape:a', 'shape:b']);

            // jsdom has no canvas or createImageBitmap. Stand in for the
            // browser's, recording what is drawn.
            const ops = [];
            const ctx = {
                set fillStyle(v) { ops.push(['fillStyle', v]); },
                fillRect: (...a) => ops.push(['fillRect', ...a]),
                drawImage: (_img, ...a) => ops.push(['drawImage', ...a]),
            };
            const realGetContext = HTMLCanvasElement.prototype.getContext;
            const realToBlob = HTMLCanvasElement.prototype.toBlob;
            HTMLCanvasElement.prototype.getContext = function getContext() { return ctx; };
            HTMLCanvasElement.prototype.toBlob = function toBlob(cb, type) {
                ops.push(['toBlob', type, this.width, this.height]);
                cb(new Blob(['flat-png'], { type }));
            };
            // tldraw's own 2x render of a very wide page: 4000 x 1000.
            global.createImageBitmap = vi.fn(async () => ({ width: 4000, height: 1000, close: vi.fn() }));
            try {
                const out = await api.current.exportPng();

                expect(tl.exportToBlob).toHaveBeenCalledTimes(1);
                const [{ editor: passed, ids, format, opts }] = tl.exportToBlob.mock.calls[0];
                expect(passed).toBe(editor);
                expect(ids).toEqual(['shape:a', 'shape:b']);
                expect(format).toBe('png');
                expect(opts).toMatchObject({ darkMode: false, background: false });
                // 900 wide + padding, rendered at tldraw's 2x, must fit 2000px.
                expect(opts.scale * (900 + 64) * 2).toBeLessThanOrEqual(2000);

                // White, painted over the whole canvas BEFORE the ink.
                expect(ops[0]).toEqual(['fillStyle', '#ffffff']);
                expect(ops[1]).toEqual(['fillRect', 0, 0, 2000, 500]);
                expect(ops[2]).toEqual(['drawImage', 0, 0, 2000, 500]);
                expect(ops.at(-1)).toEqual(['toBlob', 'image/png', 2000, 500]);
                expect(out).toMatchObject({ mediaType: 'image/png', width: 2000, height: 500 });
                expect(atob(out.base64)).toBe('flat-png');
            } finally {
                HTMLCanvasElement.prototype.getContext = realGetContext;
                HTMLCanvasElement.prototype.toBlob = realToBlob;
                delete global.createImageBitmap;
            }
        });

        it('an empty page is refused before tldraw is asked', async () => {
            const { api } = await mountWithApi();
            await expect(api.current.exportPng()).rejects.toMatchObject({ code: 'empty' });
            expect(tl.exportToBlob).not.toHaveBeenCalled();
        });
    });

    describe('a photo sketch note opens on its first page (HANDWRITING.md §3)', () => {
        const shape = (id, type, index, y, extra = {}) => ({ id, typeName: 'shape', type, index, x: 0, y, props: { w: 1000, h: 1333 }, ...extra });
        const snap = (...shapes) => JSON.stringify({ store: Object.fromEntries(shapes.map((r) => [r.id, r])), schema: {} });

        // jsdom does no layout; the fit waits for a measured container.
        let rect;
        beforeEach(() => {
            rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
                left: 0, top: 0, right: 390, bottom: 700, width: 390, height: 700, x: 0, y: 0, toJSON: () => ({}),
            });
        });
        afterEach(() => rect.mockRestore());

        it('zooms to the first image shape by index, no further in than 100%, camera only', async () => {
            render(
                <HandwrittenEditor
                    content={snap(shape('shape:b', 'image', 'a2', 1381), shape('shape:a', 'image', 'a1', 0), shape('shape:c', 'draw', 'a3', 10, { props: {} }))}
                    setContent={setContent}
                />,
                { wrapper: AllProviders }
            );
            const editor = tl.editors.at(-1);
            await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalledTimes(1));
            expect(editor.zoomToBounds).toHaveBeenCalledWith({ x: 0, y: 0, w: 1000, h: 1333 }, { targetZoom: 1, inset: 32 });
            // Only once the viewport has its real size: before that tldraw
            // assumes 1080×720, and a fit then lands at 100%, off to one side.
            expect(editor.updateViewportScreenBounds).toHaveBeenCalled();
            expect(editor.updateViewportScreenBounds.mock.invocationCallOrder[0])
                .toBeLessThan(editor.zoomToBounds.mock.invocationCallOrder[0]);
            // Once: later resizes leave the writer's camera alone.
            await new Promise((r) => setTimeout(r, 260));
            expect(editor.zoomToBounds).toHaveBeenCalledTimes(1);
            // Nothing was written: the camera is not the document.
            expect(setContent).not.toHaveBeenCalled();
        });

        it('an ordinary saved sketch opens with all of its ink in view, no further in than 100% (review 2.11)', async () => {
            render(<HandwrittenEditor content={snap(shape('shape:a', 'draw', 'a1', 0, { props: {} }))} setContent={setContent} />, { wrapper: AllProviders });
            const editor = tl.editors.at(-1);
            editor.getCurrentPageBounds.mockReturnValue({ x: 0, y: 0, w: 900, h: 2400 });
            await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalledTimes(1));
            expect(editor.zoomToBounds).toHaveBeenCalledWith({ x: 0, y: 0, w: 900, h: 2400 }, { targetZoom: 1, inset: 32 });
            expect(tl.loads).toHaveLength(1);
            expect(setContent).not.toHaveBeenCalled();
        });
    });

    describe('the Fine pen', () => {
        // A stroke as tldraw's Drawing state creates it: one point, scale 1.
        const newStroke = (props = {}) => ({
            id: 'shape:new', typeName: 'shape', type: 'draw',
            props: { size: 's', scale: 1, segments: [{ type: 'free', points: [{ x: 0, y: 0, z: 0.5 }] }], ...props },
        });
        const liveHandler = (editor) => {
            const live = editor.beforeCreate.filter((_, i) => editor.beforeCreateOffs[i].mock.calls.length === 0);
            expect(live).toHaveLength(1);
            expect(live[0].typeName).toBe('shape');
            return live[0].handler;
        };
        const drawing = (editor) => { editor.setCurrentTool('draw'); editor.toolState = 'drawing'; };

        // New sketches start on Fine (Chef, 2026-11-16); choosing it again is harmless.
        const chooseFine = async (user) => {
            await user.click(await screen.findByRole('button', { name: 'Pen colour and size' }));
            await user.click(screen.getByRole('button', { name: 'Size: Fine' }));
        };

        it('is the default: a new sketch is on Fine, the smallest line, and a new stroke is scaled down', async () => {
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            expect(editor.setStyleForNextShapes).toHaveBeenCalledWith(DefaultSizeStyle, 's');
            drawing(editor);
            expect(liveHandler(editor)(newStroke(), 'user').props.scale).toBe(0.5);
            await user.click(await screen.findByRole('button', { name: 'Pen colour and size' }));
            expect(screen.getByRole('button', { name: 'Size: Fine' })).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByRole('button', { name: 'Size: Small' })).toHaveAttribute('aria-pressed', 'false');
        });

        it('sets the scale rather than multiplying it, so a long stroke is not halved again when tldraw splits it', async () => {
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await chooseFine(user);
            const editor = tl.editors.at(-1);
            drawing(editor);
            // tldraw's continuation shape copies the previous (Fine) scale.
            expect(liveHandler(editor)(newStroke({ scale: 0.5 }), 'user').props.scale).toBe(0.5);
            // In dynamic-size mode tldraw starts a stroke at 1/zoom.
            editor.user.getIsDynamicResizeMode.mockReturnValue(true);
            editor.getZoomLevel.mockReturnValue(2);
            expect(liveHandler(editor)(newStroke({ scale: 0.5 }), 'user').props.scale).toBe(0.25);
        });

        it('leaves every stroke already on the page alone (a sketch loading runs this handler too)', async () => {
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            const handler = liveHandler(editor);
            const saved = newStroke({ segments: [{ type: 'free', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 9, y: 2 }] }] });
            // The draw tool is active but idle: this is a load, a paste, an undo.
            editor.setCurrentTool('draw');
            expect(handler(newStroke(), 'user').props.scale).toBe(1);
            // Mid-drawing, a many-point record is still not a new stroke.
            editor.toolState = 'drawing';
            expect(handler(saved, 'user')).toBe(saved);
        });

        it('touches only draw strokes at size s, from the user', async () => {
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            const editor = tl.editors.at(-1);
            const handler = liveHandler(editor);
            drawing(editor);
            const geo = { id: 'shape:g', typeName: 'shape', type: 'geo', props: { size: 's', scale: 1 } };
            const highlight = { ...newStroke(), type: 'highlight' };
            const medium = newStroke({ size: 'm' });
            const remote = newStroke();
            expect(handler(geo, 'user')).toBe(geo);
            expect(handler(highlight, 'user')).toBe(highlight);
            expect(handler(medium, 'user')).toBe(medium);
            expect(handler(remote, 'remote')).toBe(remote);
        });

        it('Fine is listed first; choosing it halves new strokes, Small brings scale 1 back', async () => {
            setViewport(true);
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await user.click(await screen.findByRole('button', { name: 'Pen colour and size' }));
            const sizes = within(screen.getByRole('group', { name: 'Pen size' })).getAllByRole('button');
            expect(sizes.map((b) => b.getAttribute('aria-label'))).toEqual(['Size: Fine', 'Size: Small', 'Size: Medium', 'Size: Large', 'Size: Extra large']);

            const editor = tl.editors.at(-1);
            const handler = liveHandler(editor);
            await user.click(sizes[0]);
            expect(screen.getByRole('button', { name: 'Size: Fine' })).toHaveAttribute('aria-pressed', 'true');
            drawing(editor);
            expect(handler(newStroke(), 'user').props.scale).toBe(0.5);
            await user.click(screen.getByRole('button', { name: 'Size: Small' }));
            expect(editor.setStyleForNextShapes).toHaveBeenLastCalledWith(DefaultSizeStyle, 's');
            expect(screen.getByRole('button', { name: 'Size: Small' })).toHaveAttribute('aria-pressed', 'true');
            drawing(editor);
            expect(handler(newStroke(), 'user').props.scale).toBe(1);

            await user.click(screen.getByRole('button', { name: 'Size: Fine' }));
            expect(editor.setStyleForNextShapes).toHaveBeenLastCalledWith(DefaultSizeStyle, 's');
            expect(handler(newStroke(), 'user').props.scale).toBe(0.5);
        });

        it("the pen button's dot is smallest on Fine", async () => {
            setViewport(true);
            const user = userEvent.setup();
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            const pen = await screen.findByRole('button', { name: 'Pen colour and size' });
            const dotWidth = () => parseFloat(getComputedStyle(pen.querySelector('[aria-hidden]')).width);
            // A new sketch starts on Fine.
            const fine = dotWidth();
            expect(fine).toBeGreaterThan(0);
            await user.click(pen);
            await user.click(screen.getByRole('button', { name: 'Size: Small' }));
            expect(dotWidth()).toBeGreaterThan(fine);
        });

        it('does not stack handlers when tldraw rebuilds its editor', async () => {
            render(<HandwrittenEditor content="" setContent={setContent} />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            await act(async () => { tl.rebuild(); });
            expect(tl.editors.length).toBeGreaterThanOrEqual(2);
            expect(tl.editors[0].beforeCreateOffs[0]).toHaveBeenCalledTimes(1);
            const live = tl.editors.flatMap((e) => e.beforeCreateOffs).filter((off) => off.mock.calls.length === 0);
            expect(live).toHaveLength(1);
        });

        it('is not registered on a read-only sketch', async () => {
            render(<HandwrittenEditor content="" setContent={setContent} readOnly />, { wrapper: AllProviders });
            await screen.findByTestId('tldraw-mock');
            expect(tl.editors.at(-1).sideEffects.registerBeforeCreateHandler).not.toHaveBeenCalled();
        });
    });
});

// ── Review 2026-11 (DOCS/NOTEGEEK_TODOGEEK_REVIEW_2026-11.md) ──────────────
describe('HandwrittenEditor — the 2026-11 review', () => {
    let setContent;
    const SHAPE = (id) => ({ changes: { added: { [id]: { id, typeName: 'shape' } }, updated: {}, removed: {} } });
    const snapOf = (ids) => ({ store: Object.fromEntries(ids.map((id) => [id, { id, typeName: 'shape', index: 'a1', x: 0, y: 0, props: {} }])), schema: {} });
    const json = (ids) => JSON.stringify(snapOf(ids));
    const mount = async (props = {}) => {
        const utils = render(<HandwrittenEditor content="" setContent={setContent} {...props} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        return { ...utils, editor: tl.editors.at(-1) };
    };
    const container = () => screen.getByTestId('tldraw-mock').parentElement;

    beforeEach(() => {
        setContent = vi.fn();
        tl.renders.length = 0;
        tl.editors.length = 0;
        tl.loads.length = 0;
        observers.length = 0;
        localStorage.clear();
        setViewport(false);
    });

    describe('2.1 saving without serialising every pointer frame', () => {
        it('listens to user changes to the document only, and serialises once per pause with the current API', async () => {
            vi.useFakeTimers({ shouldAdvanceTime: true });
            try {
                const { editor } = await mount();
                expect(editor.listenerFilters[0]).toEqual({ scope: 'document', source: 'user' });
                editor.store.getStoreSnapshot.mockReturnValue(snapOf(['shape:1']));
                // a stroke: dozens of store changes, one per pointer frame
                for (let i = 0; i < 50; i += 1) act(() => editor.emit(SHAPE('shape:1')));
                // hovering, panning: session records, never the document listener
                for (let i = 0; i < 50; i += 1) act(() => editor.emit({ changes: { added: {}, updated: { 'pointer:pointer': [{}, {}], 'camera:page:page': [{}, {}] }, removed: {} } }));
                expect(editor.store.getStoreSnapshot).not.toHaveBeenCalled();
                await act(async () => { vi.advanceTimersByTime(500); });
                expect(editor.store.getStoreSnapshot).toHaveBeenCalledTimes(1);
                expect(setContent).toHaveBeenCalledTimes(1);
                expect(editor.store.getSnapshot).not.toHaveBeenCalled(); // deprecated: warns every call
            } finally {
                vi.useRealTimers();
            }
        });

        it('a load is a remote change: it never comes back as a save', async () => {
            await mount({ content: json(['shape:a']) });
            expect(tl.loads).toEqual([{ remote: true }]);
            expect(tl.editors.at(-1).store.loadSnapshot).not.toHaveBeenCalled();
        });
    });

    describe('1.17 our own save coming back never reloads the canvas', () => {
        it('the echo of a save is ignored even after more ink; outside content (History restore) is loaded', async () => {
            vi.useFakeTimers({ shouldAdvanceTime: true });
            try {
                const { editor, rerender } = await mount();
                editor.store.getStoreSnapshot.mockReturnValue(snapOf(['shape:1']));
                act(() => editor.emit(SHAPE('shape:1')));
                await act(async () => { vi.advanceTimersByTime(500); });
                const saved = setContent.mock.calls.at(-1)[0];
                // The writer starts the next word before the page echoes the save.
                editor.store.getStoreSnapshot.mockReturnValue(snapOf(['shape:1', 'shape:2']));
                act(() => editor.emit(SHAPE('shape:2')));
                // ...and that next stroke is itself saved before the first echo lands.
                await act(async () => { vi.advanceTimersByTime(500); });
                expect(setContent.mock.calls.at(-1)[0]).toContain('shape:2');
                rerender(<HandwrittenEditor content={saved} setContent={setContent} />);
                expect(tl.loads).toHaveLength(0); // shape:2 survives the stale echo
                // A version restored from History is not ours: it loads.
                rerender(<HandwrittenEditor content={json(['shape:old'])} setContent={setContent} />);
                expect(tl.loads).toEqual([{ remote: true }]);
            } finally {
                vi.useRealTimers();
            }
        });
    });

    describe('1.2 pending strokes are handed over, never dropped', () => {
        it('on unmount', async () => {
            const { editor, unmount } = await mount();
            editor.store.getStoreSnapshot.mockReturnValue(snapOf(['shape:1']));
            act(() => editor.emit(SHAPE('shape:1')));
            expect(setContent).not.toHaveBeenCalled();
            unmount();
            expect(setContent).toHaveBeenCalledWith(expect.stringContaining('shape:1'));
        });

        it('when the app is hidden, or the page goes away', async () => {
            const { editor } = await mount();
            editor.store.getStoreSnapshot.mockReturnValue(snapOf(['shape:1']));
            act(() => editor.emit(SHAPE('shape:1')));
            const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
            try {
                act(() => { document.dispatchEvent(new Event('visibilitychange')); });
            } finally {
                vis.mockRestore();
            }
            expect(setContent).toHaveBeenCalledTimes(1);
            editor.store.getStoreSnapshot.mockReturnValue(snapOf(['shape:1', 'shape:2']));
            act(() => editor.emit(SHAPE('shape:2')));
            act(() => { window.dispatchEvent(new Event('pagehide')); });
            expect(setContent).toHaveBeenCalledTimes(2);
        });

        it('the page can flush first: flush() returns the pending body, or null', async () => {
            const api = { current: null };
            const { editor } = await mount({ sketchApiRef: api });
            expect(api.current.flush()).toBeNull();
            editor.store.getStoreSnapshot.mockReturnValue(snapOf(['shape:1']));
            act(() => editor.emit(SHAPE('shape:1')));
            let out;
            act(() => { out = api.current.flush(); });
            expect(out).toContain('shape:1');
            expect(setContent).toHaveBeenCalledWith(out);
        });
    });

    describe('1.18 images', () => {
        it('tldraw is told the size limits, and a file goes through our handler (shrunk, refused by name)', async () => {
            const { editor } = await mount();
            expect(tl.renders.at(-1).props).toMatchObject({ maxImageDimension: 1600 });
            expect(tl.renders.at(-1).props.maxAssetSize).toBeGreaterThan(0);
            expect(editor.registerExternalAssetHandler).toHaveBeenCalledWith('file', expect.any(Function));
            await expect(editor.assetHandlers.file({ file: new File(['x'], 'notes.pdf', { type: 'application/pdf' }) })).rejects.toThrow(/notes\.pdf/);
            expect(await screen.findByText(/“notes\.pdf” is not an image/)).toBeInTheDocument();
        });
    });

    describe('2.2 pickers and tooltips render inside the sketch (visible in fullscreen)', () => {
        it('the pen picker portals into the container', async () => {
            const user = userEvent.setup();
            await mount();
            await user.click(screen.getByRole('button', { name: 'Pen colour and size' }));
            const dialog = await screen.findByRole('dialog', { name: 'Pen colour and size' });
            expect(container().contains(dialog)).toBe(true);
        });
    });

    describe('2.3 pen mode from the first touch', () => {
        it('a device that has had a pen opens in pen mode; a pen press is remembered', async () => {
            const { editor, unmount } = await mount();
            expect(editor.updateInstanceState).not.toHaveBeenCalledWith({ isPenMode: true });
            act(() => { screen.getByTestId('tl-canvas').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen', button: 0, buttons: 1, bubbles: true })); });
            unmount();
            const again = await mount();
            expect(again.editor.instance.isPenMode).toBe(true);
        });

        it('"Finger draws" keeps pen mode off, and is remembered', async () => {
            localStorage.setItem('notegeek:sketchPenSeen', '1');
            const user = userEvent.setup();
            const { editor } = await mount();
            expect(editor.instance.isPenMode).toBe(true);
            await user.click(screen.getByRole('button', { name: 'More' }));
            await user.click(await screen.findByRole('checkbox', { name: 'Finger draws' }));
            await waitFor(() => expect(editor.instance.isPenMode).toBe(false));
            expect(localStorage.getItem('notegeek:sketchFingerDraws')).toBe('1');
        });
    });

    describe('2.4 palm and handedness', () => {
        it('in pen mode, a palm on the toolbar presses nothing; a fingertip with the pen away still works', async () => {
            localStorage.setItem('notegeek:sketchPenSeen', '1');
            const { editor } = await mount();
            const eraser = screen.getByRole('button', { name: 'Eraser' });
            const press = (init) => {
                act(() => { eraser.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true, cancelable: true, ...init })); });
                act(() => { eraser.click(); });
            };
            press({ width: 40, height: 40 }); // a palm
            expect(editor.setCurrentTool).not.toHaveBeenCalledWith('eraser');
            await new Promise((r) => setTimeout(r, 850));
            press({ width: 8, height: 8 }); // a fingertip, no pen nearby
            expect(editor.setCurrentTool).toHaveBeenLastCalledWith('eraser');
        });

        it('the bar can sit on any edge, remembered on this device', async () => {
            const user = userEvent.setup();
            await mount();
            await user.click(screen.getByRole('button', { name: 'More' }));
            await user.click(await screen.findByRole('button', { name: 'Toolbar: Left' }));
            // (More is still open, so the page behind it is aria-hidden.)
            const bar = screen.getByRole('toolbar', { name: 'Drawing tools', hidden: true });
            expect(bar).toHaveAttribute('data-bar-position', 'left');
            expect(bar).toHaveAttribute('aria-orientation', 'vertical');
            expect(localStorage.getItem('notegeek:sketchBarPosition')).toBe('left');
        });
    });

    describe('2.5 / 2.6 the short bar and its More', () => {
        it('More holds Select, Redo, Highlighter and Zoom to fit', async () => {
            setViewport(true);
            const user = userEvent.setup();
            const { editor } = await mount();
            await user.click(screen.getByRole('button', { name: 'More' }));
            const more = await screen.findByRole('dialog', { name: 'More' });
            for (const name of ['Select', 'Redo', 'Highlighter', 'Zoom to fit']) expect(within(more).getByRole('button', { name })).toBeInTheDocument();
            await user.click(within(more).getByRole('button', { name: 'Zoom to fit' }));
            expect(editor.zoomToFit).toHaveBeenCalled();
        });

        it("the bar follows the container's width, not the viewport's", async () => {
            // A desktop viewport, but the sketch has only 760px beside the sidebar.
            const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 760, bottom: 700, width: 760, height: 700, x: 0, y: 0, toJSON: () => ({}) });
            try {
                await mount();
                expect(screen.getByRole('toolbar', { name: 'Drawing tools' })).toHaveAttribute('data-bar-full', 'false');
                expect(screen.queryByRole('button', { name: 'Shapes' })).not.toBeInTheDocument();
            } finally {
                rect.mockRestore();
            }
        });

        it('a phone narrower than the short bar gets the tight bar: Paper and Fullscreen are in More', async () => {
            setViewport(true);
            const user = userEvent.setup();
            const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 360, bottom: 700, width: 360, height: 700, x: 0, y: 0, toJSON: () => ({}) });
            try {
                await mount();
                const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
                expect(bar).toHaveAttribute('data-bar-tight', 'true');
                expect(within(bar).queryByRole('button', { name: 'Fullscreen' })).not.toBeInTheDocument();
                expect(within(bar).queryByRole('button', { name: 'Paper' })).not.toBeInTheDocument();
                for (const name of ['Move', 'Write', 'Eraser', 'Undo', 'More']) expect(within(bar).getByRole('button', { name })).toBeInTheDocument();
                await user.click(within(bar).getByRole('button', { name: 'More' }));
                const more = await screen.findByRole('dialog', { name: 'More' });
                expect(within(more).getByRole('button', { name: 'Paper' })).toBeInTheDocument();
                expect(within(more).getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
            } finally {
                rect.mockRestore();
            }
        });

        it('at 390px the short bar still carries Paper and Fullscreen itself', async () => {
            setViewport(true);
            const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 390, bottom: 700, width: 390, height: 700, x: 0, y: 0, toJSON: () => ({}) });
            try {
                await mount();
                const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
                expect(bar).toHaveAttribute('data-bar-tight', 'false');
                expect(within(bar).getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
                expect(within(bar).getByRole('button', { name: 'Paper' })).toBeInTheDocument();
            } finally {
                rect.mockRestore();
            }
        });
    });

    describe('2.11 sketch usability', () => {
        it('a saved sketch opens to be read (hand tool); the first pen touch arms the pen', async () => {
            const { editor, unmount } = await mount({ content: json(['shape:a']) });
            expect(editor.getCurrentToolId()).toBe('hand');
            act(() => { screen.getByTestId('tl-canvas').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen', button: 0, buttons: 1, bubbles: true })); });
            expect(editor.getCurrentToolId()).toBe('draw');
            unmount();
            // a new sketch is ready to write on
            const fresh = await mount();
            expect(fresh.editor.getCurrentToolId()).toBe('draw');
        });

        it('the camera is remembered per sketch and restored on opening', async () => {
            vi.useFakeTimers({ shouldAdvanceTime: true });
            try {
                const { editor, unmount } = await mount({ content: json(['shape:a']), noteId: 'n1' });
                editor.getCamera.mockReturnValue({ x: -120, y: -900, z: 1.5 });
                act(() => editor.emit({ changes: { added: {}, updated: { 'camera:page:page': [{}, {}] }, removed: {} } }));
                await act(async () => { vi.advanceTimersByTime(1000); });
                unmount();
                const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 390, bottom: 700, width: 390, height: 700, x: 0, y: 0, toJSON: () => ({}) });
                try {
                    const again = await mount({ content: json(['shape:a']), noteId: 'n1' });
                    await act(async () => { vi.advanceTimersByTime(300); });
                    expect(again.editor.setCamera).toHaveBeenCalledWith({ x: -120, y: -900, z: 1.5 });
                    expect(again.editor.zoomToBounds).not.toHaveBeenCalled();
                } finally {
                    rect.mockRestore();
                }
            } finally {
                vi.useRealTimers();
            }
        });

        it('D8: the first ink writes the paper it was written on into the sketch', async () => {
            localStorage.setItem('notegeek:sketchPaper', JSON.stringify({ color: 'warm', pattern: 'lined' }));
            const { editor } = await mount();
            expect(editor.updateDocumentSettings).not.toHaveBeenCalled();
            act(() => editor.emit(SHAPE('shape:1')));
            expect(editor.updateDocumentSettings).toHaveBeenCalledWith({ meta: { paperColor: 'warm', paperPattern: 'lined' } });
            act(() => editor.emit(SHAPE('shape:2')));
            expect(editor.updateDocumentSettings).toHaveBeenCalledTimes(1);
        });

        it('the ink swatches sit on the paper, so dark ink shows on a dark popover', async () => {
            localStorage.setItem('notegeek:sketchPaper', JSON.stringify({ color: 'warm', pattern: 'plain' }));
            const user = userEvent.setup();
            await mount();
            await user.click(screen.getByRole('button', { name: 'Pen colour and size' }));
            const colours = await screen.findByRole('group', { name: 'Pen colour' });
            expect(getComputedStyle(colours).backgroundColor).toBe('rgb(244, 238, 223)');
        });

        it('the bar clears the gesture bar (safe-area inset)', async () => {
            await mount();
            const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
            const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
            const cls = [...bar.classList].find((c) => css.includes(`.${c}{`) && css.includes('safe-area-inset-bottom'));
            expect(cls).toBeTruthy();
        });
    });

    describe('2.12 cheap wins', () => {
        it('two fingers tapped together undo; a pinch does not', async () => {
            const { editor } = await mount();
            const canvas = screen.getByTestId('tl-canvas');
            const fire = (type, id, x = 10) => act(() => { canvas.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: id, clientX: x, clientY: 10, bubbles: true })); });
            fire('pointerdown', 1); fire('pointerdown', 2); fire('pointerup', 1); fire('pointerup', 2);
            expect(editor.undo).toHaveBeenCalledTimes(1);
            fire('pointerdown', 3); fire('pointerdown', 4); fire('pointermove', 4, 80); fire('pointerup', 3); fire('pointerup', 4);
            expect(editor.undo).toHaveBeenCalledTimes(1);
        });

        it('Share as image hands a PNG to the share sheet', async () => {
            const user = userEvent.setup();
            const { editor } = await mount();
            editor.shapeIds = new Set(['shape:a']);
            const realGetContext = HTMLCanvasElement.prototype.getContext;
            const realToBlob = HTMLCanvasElement.prototype.toBlob;
            HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage() {}, set fillStyle(_v) {} });
            HTMLCanvasElement.prototype.toBlob = function toBlob(cb, type) { cb(new Blob(['png'], { type })); };
            global.createImageBitmap = vi.fn(async () => ({ width: 100, height: 100, close() {} }));
            navigator.canShare = vi.fn(() => true);
            navigator.share = vi.fn(async () => {});
            try {
                await user.click(screen.getByRole('button', { name: 'More' }));
                await user.click(await screen.findByRole('button', { name: 'Share as image' }));
                await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1));
                const [{ files }] = navigator.share.mock.calls[0];
                expect(files[0].name).toBe('handwritten.png');
                expect(files[0].type).toBe('image/png');
            } finally {
                HTMLCanvasElement.prototype.getContext = realGetContext;
                HTMLCanvasElement.prototype.toBlob = realToBlob;
                delete global.createImageBitmap;
                delete navigator.canShare;
                delete navigator.share;
            }
        });

        it('the pen picker offers the last pens used, one tap each', async () => {
            const user = userEvent.setup();
            const { editor } = await mount();
            await user.click(screen.getByRole('button', { name: 'Pen colour and size' }));
            await user.click(await screen.findByRole('button', { name: 'Colour: blue' }));
            await user.click(screen.getByRole('button', { name: 'Colour: red' }));
            const strip = screen.getByRole('group', { name: 'Recent pens' });
            await user.click(within(strip).getByRole('button', { name: 'Recent pen: blue, Fine' }));
            expect(editor.setStyleForNextShapes).toHaveBeenLastCalledWith(DefaultColorStyle, 'blue');
        });
    });
});

// ── A search hit opens the note at the words (DOCS/HANDWRITING.md §5) ──────
describe('HandwrittenEditor: a search hit on the page', () => {
    // Printed handwriting, one draw shape per letter (packages/ink's inkLines tests).
    const LINES = ['Garage door quote from Hendricks', 'call back before Friday', 'ask about the side gate', 'budget about two thousand', 'pick paint at the yard', 'tell Sam about the gate'];
    function page(lines = LINES) {
        const shapes = [];
        lines.forEach((text, row) => {
            const baseline = 40 + row * 30;
            let at = 20;
            for (const ch of text) {
                if (ch === ' ') { at += 9; continue; }
                const tall = /[bdfhklt]|[A-Z]/.test(ch);
                const deep = /[gjpqy]/.test(ch);
                const top = baseline - (tall ? 18 : 10);
                const id = `shape:s${shapes.length}`;
                shapes.push({ id, typeName: 'shape', type: 'draw', index: `a${String(shapes.length).padStart(4, '0')}`, x: at, y: top, props: { w: 7, h: baseline + (deep ? 7 : 0) - top } });
                at += 8.5;
            }
        });
        return JSON.stringify({ store: Object.fromEntries(shapes.map((r) => [r.id, r])), schema: {} });
    }
    const TEXT = LINES.join('\n');
    let setContent;
    let rect;
    const mount = async (props = {}) => {
        const utils = render(<HandwrittenEditor content={page()} setContent={setContent} noteId="n1" {...props} />, { wrapper: AllProviders });
        await screen.findByTestId('tldraw-mock');
        return { ...utils, editor: tl.editors.at(-1) };
    };

    beforeEach(() => {
        setContent = vi.fn();
        tl.renders.length = 0;
        tl.editors.length = 0;
        tl.loads.length = 0;
        localStorage.clear();
        observers.length = 0;
        setViewport(false);
        rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
            left: 0, top: 0, right: 800, bottom: 700, width: 800, height: 700, x: 0, y: 0, toJSON: () => ({}),
        });
    });
    afterEach(() => rect.mockRestore());

    it('opens at the line, highlights the words, and writes nothing', async () => {
        const { editor, container } = await mount({ find: { query: 'Friday', text: TEXT, loading: false } });
        await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalled());
        // The jump replaces the first view: the whole line 2 (y about 52..70), at most 100%.
        expect(editor.zoomToBounds).toHaveBeenCalledTimes(1);
        const [box, opts] = editor.zoomToBounds.mock.calls[0];
        expect(box.y).toBeGreaterThan(45);
        expect(box.y + box.h).toBeLessThan(80);
        expect(opts).toMatchObject({ targetZoom: 1 });
        expect(opts.animation).toBeUndefined();
        // The highlight is drawn on the canvas layer, not added to the store.
        const rects = container.querySelectorAll('.tl-shapes [data-find-rect]');
        expect(rects).toHaveLength(1);
        expect(rects[0].style.transform).toMatch(/translate\(1\d\d(\.\d+)?px, [45]\d(\.\d+)?px\)/);
        expect(screen.getByText('1 of 1')).toBeInTheDocument();
        expect(screen.getByText('call back before Friday')).toHaveAttribute('aria-live', 'polite');
        // Nothing in the document changed and nothing was saved.
        await new Promise((r) => setTimeout(r, 500));
        expect(editor.store.mergeRemoteChanges).toHaveBeenCalledTimes(1); // the load
        expect(editor.updateDocumentSettings).not.toHaveBeenCalled();
        expect(setContent).not.toHaveBeenCalled();
        expect(editor.store.getStoreSnapshot).not.toHaveBeenCalled();
    });

    it('a find jump is not remembered as the note\'s camera', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            const { editor, unmount } = await mount({ find: { query: 'gate', text: TEXT, loading: false } });
            await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalled());
            editor.getCamera.mockReturnValue({ x: -300, y: -100, z: 1 });
            act(() => editor.emit({ changes: { added: {}, updated: { 'camera:page:page': [{}, {}] }, removed: {} } }));
            await act(async () => { vi.advanceTimersByTime(1500); });
            unmount();
            expect(localStorage.getItem('notegeek:sketchCameras') || '').not.toContain('n1');
        } finally {
            vi.useRealTimers();
        }
    });

    it('Next steps through the hits; Esc closes the bar and the highlight', async () => {
        const user = userEvent.setup();
        const { editor, container } = await mount({ find: { query: 'gate', text: TEXT, loading: false } });
        await screen.findByText('1 of 2');
        expect(screen.getByText('ask about the side gate')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Next match' }));
        expect(screen.getByText('2 of 2')).toBeInTheDocument();
        expect(screen.getByText('tell Sam about the gate')).toBeInTheDocument();
        expect(editor.zoomToBounds).toHaveBeenCalledTimes(2);
        expect(editor.zoomToBounds.mock.calls[1][0].y).toBeGreaterThan(170);
        // Shift+Enter in the bar goes back.
        await user.keyboard('{Shift>}{Enter}{/Shift}');
        expect(screen.getByText('1 of 2')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('region', { name: 'Search hit on this page' })).not.toBeInTheDocument();
        expect(container.querySelector('[data-find-rect]')).toBeNull();
    });

    it('the pen writing removes the highlight', async () => {
        const { editor, container } = await mount({ find: { query: 'Friday', text: TEXT, loading: false } });
        await screen.findByText('1 of 1');
        expect(container.querySelector('[data-find-rect]')).not.toBeNull();
        act(() => editor.emit({ changes: { added: { 'shape:new': { id: 'shape:new', typeName: 'shape' } }, updated: {}, removed: {} } }));
        expect(container.querySelector('[data-find-rect]')).toBeNull();
        expect(screen.queryByText('1 of 1')).not.toBeInTheDocument();
    });

    it('waits for the text, then jumps instead of the usual first view', async () => {
        const { editor, rerender } = await mount({ find: { query: 'Friday', loading: true } });
        await new Promise((r) => setTimeout(r, 300));
        expect(editor.zoomToBounds).not.toHaveBeenCalled();
        rerender(<HandwrittenEditor content={page()} setContent={setContent} noteId="n1" find={{ query: 'Friday', text: TEXT, loading: false }} />);
        await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalledTimes(1));
        expect(editor.zoomToBounds.mock.calls[0][0].y).toBeGreaterThan(45);
    });

    it('words not in the text (a title hit): the note opens as usual, no bar', async () => {
        const { editor } = await mount({ find: { query: 'zebra', text: TEXT, loading: false } });
        await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalledTimes(1));
        expect(editor.zoomToBounds).toHaveBeenCalledWith({ x: 0, y: 0, w: 900, h: 400 }, { targetZoom: 1, inset: 32 });
        expect(screen.queryByRole('region', { name: 'Search hit on this page' })).not.toBeInTheDocument();
    });

    it('no text at all (an old gateway): opens as usual, no bar', async () => {
        const { editor } = await mount({ find: { query: 'gate', text: null, loading: false } });
        await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole('region', { name: 'Search hit on this page' })).not.toBeInTheDocument();
    });

    it('no line can be placed: opens as usual, says so, and offers the text', async () => {
        const user = userEvent.setup();
        // Only a drawing on the page; the words are in the text.
        const drawing = JSON.stringify({ store: { 'shape:g': { id: 'shape:g', typeName: 'shape', type: 'geo', index: 'a1', x: 0, y: 0, props: { w: 300, h: 200 } } }, schema: {} });
        const { editor } = await mount({ content: drawing, find: { query: 'gate', text: 'the side gate', loading: false } });
        await waitFor(() => expect(editor.zoomToBounds).toHaveBeenCalledTimes(1));
        expect(editor.zoomToBounds).toHaveBeenCalledWith({ x: 0, y: 0, w: 900, h: 400 }, { targetZoom: 1, inset: 32 });
        expect(await screen.findByText("Found in the text read from this page; its place on the page isn't known")).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'View text' }));
        const dialog = await screen.findByRole('dialog', { name: /The handwriting, as read/ });
        expect(within(dialog).getByText('the side gate')).toBeInTheDocument();
    });

    it('works on a read-only note', async () => {
        const { container } = await mount({ readOnly: true, find: { query: 'Friday', text: TEXT, loading: false } });
        await screen.findByText('1 of 1');
        expect(container.querySelector('[data-find-rect]')).not.toBeNull();
    });

    it('an unreadable note shows no bar', async () => {
        const { container } = await mount({ content: '{"not":"a snapshot"', find: { query: 'Friday', text: TEXT, loading: false } });
        await screen.findByText('This note could not be read');
        expect(screen.queryByRole('region', { name: 'Search hit on this page' })).not.toBeInTheDocument();
        expect(container.querySelector('[data-find-rect]')).toBeNull();
    });
});

describe('HandwrittenEditor: circle to make a task (the lasso)', () => {
    // One stroke at page (300..350, 300) and another well away from it.
    const stroke = (id, x, y, index) => ({
        id, typeName: 'shape', type: 'draw', index, x, y,
        props: { segments: [{ type: 'free', points: [{ x: 0, y: 0, z: 0.5 }, { x: 25, y: 0, z: 0.5 }, { x: 50, y: 0, z: 0.5 }] }], w: 50, h: 1 },
    });
    const page = (...shapes) => JSON.stringify({ store: Object.fromEntries(shapes.map((r) => [r.id, r])), schema: {} });
    const TWO = page(stroke('shape:a', 300, 300, 'a1'), stroke('shape:far', 700, 600, 'a2'));
    const LOOP = [[250, 250], [400, 250], [400, 350], [250, 350]]; // round shape:a only

    const pointer = (el, type, init = {}) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
        Object.defineProperties(event, {
            pointerId: { value: init.pointerId ?? 1 },
            pointerType: { value: init.pointerType ?? 'pen' },
        });
        act(() => { el.dispatchEvent(event); });
    };
    const drag = (el, points, init = {}) => {
        pointer(el, 'pointerdown', { clientX: points[0][0], clientY: points[0][1], ...init });
        points.slice(1).forEach(([x, y]) => pointer(el, 'pointermove', { clientX: x, clientY: y, ...init }));
        const end = points[points.length - 1];
        pointer(el, 'pointerup', { clientX: end[0], clientY: end[1], ...init });
    };
    const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });

    let setContent;
    let rect;
    let realGetContext;
    let realToBlob;
    const size = (width) => rect.mockReturnValue({ left: 0, top: 0, right: width, bottom: 900, width, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    const mount = async (props = {}) => {
        const api = { current: null };
        const onLasso = vi.fn();
        const onLassoError = vi.fn();
        const utils = render(
            <HandwrittenEditor content={TWO} setContent={setContent} noteId="n1" sketchApiRef={api} onLasso={onLasso} onLassoError={onLassoError} {...props} />,
            { wrapper: AllProviders },
        );
        await screen.findByTestId('tldraw-mock');
        return { ...utils, api, onLasso, onLassoError, editor: tl.editors.at(-1) };
    };
    const lassoButton = () => screen.getByTestId('sketch-tool-lasso');
    const layer = () => screen.getByTestId('sketch-lasso-layer');

    beforeEach(() => {
        setContent = vi.fn();
        tl.renders.length = 0;
        tl.editors.length = 0;
        tl.loads.length = 0;
        tl.exportToBlob.mockClear();
        localStorage.clear();
        observers.length = 0;
        setViewport(false);
        rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
        size(1000);
        // jsdom has no canvas or createImageBitmap: stand in for the browser's.
        realGetContext = HTMLCanvasElement.prototype.getContext;
        realToBlob = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.getContext = function getContext() { return { fillRect() {}, drawImage() {} }; };
        HTMLCanvasElement.prototype.toBlob = function toBlob(cb, type) { cb(new Blob(['circled-png'], { type })); };
        global.createImageBitmap = vi.fn(async () => ({ width: 600, height: 300, close: vi.fn() }));
    });
    afterEach(() => {
        rect.mockRestore();
        HTMLCanvasElement.prototype.getContext = realGetContext;
        HTMLCanvasElement.prototype.toBlob = realToBlob;
        delete global.createImageBitmap;
        tl.exportToBlob.mockImplementation(async ({ ids }) => {
            if (!ids?.length) throw new Error('Could not construct SVG.');
            return new Blob(['raw-png'], { type: 'image/png' });
        });
    });

    it('is not offered unless the page asks for it, and never on a read-only note', async () => {
        const { unmount } = render(<HandwrittenEditor content={TWO} setContent={setContent} />, { wrapper: AllProviders });
        await screen.findByRole('button', { name: 'Write' });
        expect(screen.queryByTestId('sketch-tool-lasso')).not.toBeInTheDocument();
        expect(screen.queryByTestId('sketch-lasso-layer')).not.toBeInTheDocument();
        unmount();
        await mount({ readOnly: true });
        expect(screen.queryByTestId('sketch-tool-lasso')).not.toBeInTheDocument();
        expect(screen.queryByTestId('sketch-lasso-layer')).not.toBeInTheDocument();
    });

    it('the lasso is a tool on the bar: picking it takes the pointer and says what to do; any other tool, or Esc, puts it down', async () => {
        const user = userEvent.setup();
        const { editor } = await mount();
        const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
        expect(within(bar).getByRole('button', { name: 'Circle to make a task' })).toBe(lassoButton());
        expect(lassoButton()).not.toHaveAttribute('aria-pressed');
        expect(layer()).toHaveAttribute('data-active', 'false');
        expect(screen.queryByTestId('sketch-lasso-prompt')).not.toBeInTheDocument();

        const toolBefore = editor.getCurrentToolId();
        await user.click(lassoButton());
        expect(lassoButton()).toHaveAttribute('aria-pressed', 'true');
        expect(layer()).toHaveAttribute('data-active', 'true');
        expect(screen.getByTestId('sketch-lasso-prompt')).toHaveTextContent('Circle some writing to make a task');
        // tldraw's own tool is untouched, and no longer shown as the one in the hand.
        expect(editor.getCurrentToolId()).toBe(toolBefore);
        expect(within(bar).getByRole('button', { name: 'Move' })).not.toHaveAttribute('aria-pressed');

        await user.click(within(bar).getByRole('button', { name: 'Write' }));
        expect(lassoButton()).not.toHaveAttribute('aria-pressed');
        expect(layer()).toHaveAttribute('data-active', 'false');
        expect(within(bar).getByRole('button', { name: 'Write' })).toHaveAttribute('aria-pressed', 'true');

        await user.click(lassoButton());
        expect(layer()).toHaveAttribute('data-active', 'true');
        await user.keyboard('{Escape}');
        expect(layer()).toHaveAttribute('data-active', 'false');
    });

    it('a loop round some writing sends a picture of just that writing, marks it, and puts the lasso down; nothing is drawn or saved', async () => {
        const user = userEvent.setup();
        const { editor, onLasso, api } = await mount();
        await user.click(lassoButton());
        drag(layer(), LOOP);
        await waitFor(() => expect(onLasso).toHaveBeenCalledTimes(1));

        expect(tl.exportToBlob).toHaveBeenCalledTimes(1);
        expect(tl.exportToBlob.mock.calls[0][0].ids).toEqual(['shape:a']);
        expect(onLasso).toHaveBeenCalledTimes(1);
        const crop = onLasso.mock.calls[0][0];
        expect(crop.shapeIds).toEqual(['shape:a']);
        expect(crop.image.mediaType).toBe('image/png');
        expect(atob(crop.image.base64)).toBe('circled-png');

        const mark = screen.getByTestId('sketch-lasso-highlight');
        // The stroke's box (300, 300, 50 x 1), 6px clear all round.
        expect(mark).toHaveAttribute('x', '294');
        expect(mark).toHaveAttribute('y', '294');
        expect(mark).toHaveAttribute('width', '62');
        expect(layer()).toHaveAttribute('data-active', 'false');

        act(() => { api.current.clearLasso(); });
        expect(screen.queryByTestId('sketch-lasso-highlight')).not.toBeInTheDocument();

        // The loop is never ink: tldraw saw no pointer, and nothing was saved.
        expect(editor.dispatch).not.toHaveBeenCalled();
        await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
        expect(setContent).not.toHaveBeenCalled();
    });

    it('a loop round nothing says so and keeps the lasso; a tap on a stroke picks that stroke', async () => {
        const user = userEvent.setup();
        const { onLasso } = await mount();
        await user.click(lassoButton());
        drag(layer(), [[100, 500], [200, 500], [200, 600], [100, 600]]);
        await settle();
        expect(await screen.findByText(/Nothing was circled/)).toBeInTheDocument();
        expect(layer()).toHaveAttribute('data-active', 'true');
        expect(tl.exportToBlob).not.toHaveBeenCalled();

        drag(layer(), [[725, 603]]); // on shape:far
        await waitFor(() => expect(onLasso).toHaveBeenCalledTimes(1));
        expect(onLasso.mock.calls[0][0].shapeIds).toEqual(['shape:far']);
    });

    it('the loop is read in page units: a panned, zoomed page circles what is under the pen', async () => {
        const user = userEvent.setup();
        const { editor, onLasso } = await mount();
        // Zoom 2, panned so page (300, 300) is at layer (100, 100).
        editor.getCamera.mockReturnValue({ x: -250, y: -250, z: 2 });
        await user.click(lassoButton());
        drag(layer(), [[60, 60], [260, 60], [260, 160], [60, 160]]); // page (280..380, 280..330)
        await waitFor(() => expect(onLasso).toHaveBeenCalledTimes(1));
        expect(onLasso.mock.calls[0][0].shapeIds).toEqual(['shape:a']);
    });

    it('a template sheet is paper, not writing: it is never circled', async () => {
        const user = userEvent.setup();
        const sheet = { id: 'shape:paper-template', typeName: 'shape', type: 'image', index: 'a0', x: 0, y: 0, isLocked: true, meta: { paperTemplate: 'meeting' }, props: { w: 1000, h: 1400 } };
        const { onLasso } = await mount({ content: page(sheet, stroke('shape:a', 300, 300, 'a1')) });
        await user.click(lassoButton());
        drag(layer(), [[10, 10], [990, 10], [990, 890], [10, 890]]); // round the sheet's centre too
        await waitFor(() => expect(onLasso).toHaveBeenCalledTimes(1));
        expect(onLasso.mock.calls[0][0].shapeIds).toEqual(['shape:a']);
    });

    it('in pen mode a finger does not circle; an export that fails is said in plain words and nothing stays marked', async () => {
        const user = userEvent.setup();
        const { editor, onLasso, onLassoError } = await mount();
        act(() => { editor.updateInstanceState({ isPenMode: true }); });
        await user.click(lassoButton());
        drag(layer(), LOOP, { pointerType: 'touch' });
        await settle();
        expect(tl.exportToBlob).not.toHaveBeenCalled();
        expect(layer()).toHaveAttribute('data-active', 'true');

        tl.exportToBlob.mockImplementation(async () => { throw new Error('no svg'); });
        drag(layer(), LOOP, { pointerType: 'pen' });
        await waitFor(() => expect(onLassoError).toHaveBeenCalledTimes(1));
        expect(onLassoError).toHaveBeenCalledWith(expect.stringMatching(/Could not turn the sketch into an image/));
        expect(onLasso).not.toHaveBeenCalled();
        expect(screen.queryByTestId('sketch-lasso-highlight')).not.toBeInTheDocument();
    });

    describe('where the button is', () => {
        const openMore = async (user) => {
            await user.click(within(screen.getByRole('toolbar', { name: 'Drawing tools' })).getByRole('button', { name: 'More' }));
            return screen.findByRole('dialog', { name: 'More' });
        };

        it('on a phone it is in More, and More is lit while the lasso is on', async () => {
            setViewport(true);
            size(390);
            const user = userEvent.setup();
            await mount();
            const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
            expect(within(bar).queryByRole('button', { name: 'Circle to make a task' })).not.toBeInTheDocument();
            const more = await openMore(user);
            await user.click(within(more).getByRole('button', { name: 'Circle to make a task' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More' })).not.toBeInTheDocument());
            expect(layer()).toHaveAttribute('data-active', 'true');
            expect(within(bar).getByRole('button', { name: 'More' })).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByTestId('sketch-lasso-prompt')).toBeInTheDocument();
        });

        it('a tablet pane too narrow for the full bar has it on the short bar', async () => {
            setViewport(true);
            size(600);
            await mount();
            const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
            expect(bar).toHaveAttribute('data-bar-full', 'false');
            expect(within(bar).getByRole('button', { name: 'Circle to make a task' })).toBeInTheDocument();
        });

        it('the tablet in portrait (800px): the full bar keeps every tool and carries the lasso, snug', async () => {
            size(800);
            await mount();
            const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
            expect(bar).toHaveAttribute('data-bar-full', 'true');
            expect(bar).toHaveAttribute('data-bar-snug', 'true');
            for (const name of ['Select', 'Highlighter', 'Sticky note', 'Insert image', 'Redo', 'Circle to make a task']) {
                expect(within(bar).getByRole('button', { name })).toBeInTheDocument();
            }
        });

        it('a wider pane keeps the full bar its air', async () => {
            size(1000);
            await mount();
            const bar = screen.getByRole('toolbar', { name: 'Drawing tools' });
            expect(bar).toHaveAttribute('data-bar-snug', 'false');
            expect(within(bar).getByRole('button', { name: 'Circle to make a task' })).toBeInTheDocument();
        });
    });
});
