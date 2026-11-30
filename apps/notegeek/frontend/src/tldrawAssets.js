// tldraw's icons, fonts and translations, served from THIS origin.
//
// Without an `assetUrls` prop <Tldraw> fetches all of them from
// https://cdn.tldraw.com/<version>/..., so the sketch editor would not open
// with no network. `@tldraw/assets` (pinned to the same version as tldraw)
// ships the files; Vite emits them under /assets/ and the service worker
// precaches the ones the editor needs (see vite.config.js, DOCS/CONTEXT.md).
//
// A module-level constant on purpose: <Tldraw> rebuilds its editor when its
// props change identity, so every mount imports this one object.
import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite';

export const tldrawAssetUrls = getAssetUrlsByImport();
