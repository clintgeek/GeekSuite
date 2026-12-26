import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { ThemeProvider as UserThemeProvider } from '@geeksuite/user';
import App from './App.jsx';
import { configureUserPlatform } from './bootstrapUser.js';
import ThemedApp from './ThemedApp.jsx';

// A new worker takes over as soon as it installs and the page reloads into it
// (GeekUpdateIndicator says "Updating…" meanwhile).
registerSW({ immediate: true });

configureUserPlatform();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <UserThemeProvider>
      <ThemedApp><App /></ThemedApp>
    </UserThemeProvider>
  </React.StrictMode>,
);
