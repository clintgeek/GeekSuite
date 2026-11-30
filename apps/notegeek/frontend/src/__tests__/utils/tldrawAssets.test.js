// The sketch editor must work with no network: every <Tldraw> mount gets
// `assetUrls` from src/tldrawAssets.js, and none of those URLs may point at
// tldraw's CDN (DOCS/OFFLINE_PLAN.md §3.2).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { tldrawAssetUrls } from '../../tldrawAssets';

const mountFiles = [
  'components/editors/HandwrittenEditor.jsx',
  'components/reference/SketchReference.jsx',
];

describe('tldrawAssetUrls', () => {
  it('has no URL on a remote origin', () => {
    const all = [
      ...Object.values(tldrawAssetUrls.fonts),
      ...Object.values(tldrawAssetUrls.icons),
      ...Object.values(tldrawAssetUrls.translations),
      ...Object.values(tldrawAssetUrls.embedIcons),
    ];
    expect(all.length).toBeGreaterThan(100);
    for (const url of all) expect(url).not.toMatch(/^(https?:)?\/\//);
  });

  it('covers the four editor fonts and the icon sprite', () => {
    expect(Object.keys(tldrawAssetUrls.fonts).sort()).toEqual(['draw', 'monospace', 'sansSerif', 'serif']);
    expect(tldrawAssetUrls.icons.check).toContain('#check');
  });

  it.each(mountFiles)('%s passes assetUrls to every <Tldraw>', (file) => {
    const src = readFileSync(resolve(__dirname, '../..', file), 'utf8');
    const mounts = src.match(/^[ \t]*<Tldraw\b[^]*?>[ \t]*$/gm) || [];
    expect(mounts.length).toBeGreaterThan(0);
    for (const m of mounts) expect(m).toContain('assetUrls={tldrawAssetUrls}');
  });
});
