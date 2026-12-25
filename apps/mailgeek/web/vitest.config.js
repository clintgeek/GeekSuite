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
    server: { deps: { inline: [/@mui/, /@emotion/, /@geeksuite/] } },
  },
});
