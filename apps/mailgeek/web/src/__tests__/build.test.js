// @vitest-environment node
// What the production build must keep (SUITE_FIT_SPEC S7, S10). One real
// `vite build` from this app's own config, kept in memory: nothing is written
// and the service worker step is left out (it only adds files around the build).
import path from 'node:path';
import { build, loadConfigFromFile } from 'vite';

const WEB = process.cwd();
const muiRoot = (id) => {
  const at = id.lastIndexOf('/node_modules/@mui/material/');
  // From the first slash: a virtual module id carries a prefix ahead of the real path.
  return at === -1 ? null : id.slice(id.indexOf('/'), at + '/node_modules/@mui/material'.length);
};

let html = '';
const muiCopies = new Set();

beforeAll(async () => {
  const { config } = await loadConfigFromFile({ command: 'build', mode: 'production' }, path.join(WEB, 'vite.config.js'), WEB);
  const plugins = config.plugins.flat(Infinity).filter((p) => p && !String(p.name).startsWith('vite-plugin-pwa'));
  const out = await build({
    ...config,
    root: WEB,
    configFile: false,
    logLevel: 'silent',
    plugins: [
      ...plugins,
      // main.jsx registers the service worker through the PWA plugin's virtual module.
      { name: 'stub-pwa-register', resolveId: (id) => (id === 'virtual:pwa-register' ? '\0pwa-register' : null), load: (id) => (id === '\0pwa-register' ? 'export const registerSW = () => {};' : null) },
      { name: 'count-mui', moduleParsed(info) { const root = muiRoot(info.id); if (root) muiCopies.add(root); } },
    ],
    build: { ...config.build, write: false, minify: false, reportCompressedSize: false },
  });
  const output = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output);
  html = String(output.find((file) => file.fileName === 'index.html')?.source || '');
}, 180000);

test('S7 the build holds exactly one copy of @mui/material', () => {
  expect([...muiCopies], [...muiCopies].join('\n')).toHaveLength(1);
});

test('S10 the built index.html carries the theme preboot script, ahead of the app', () => {
  expect(html).toContain('data-geeksuite-theme-preboot');
  expect(html).toContain('geek_theme=');
  expect(html.indexOf('data-geeksuite-theme-preboot')).toBeLessThan(html.indexOf('type="module"'));
});
