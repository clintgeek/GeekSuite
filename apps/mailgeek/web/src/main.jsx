import React from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from '@mui/material/styles';
import { CssBaseline, useMediaQuery } from '@mui/material';
import { registerSW } from 'virtual:pwa-register';
import App from './App.jsx';
import { createMailTheme } from './theme/theme.js';

registerSW({ immediate: true });

function Root() {
  const dark = useMediaQuery('(prefers-color-scheme: dark)');
  const theme = React.useMemo(() => createMailTheme(dark ? 'dark' : 'light'), [dark]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')).render(<React.StrictMode><Root /></React.StrictMode>);
