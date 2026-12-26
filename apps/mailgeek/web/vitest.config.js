import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import muiIcons from '../../../packages/ui/testing/muiIconsPlugin.js';

export default defineConfig({
  plugins: [muiIcons(), react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.js'],
    include: ['src/**/*.test.{js,jsx}'],
    // The compose and drafts flows are long (4 s alone on a quiet machine) and the
    // whole suite runs in parallel: the default 5 s leaves them no room.
    testTimeout: 15000,
    server: { deps: { inline: [/@mui/, /@emotion/, /@geeksuite/] } },
  },
});
