import React from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { CssBaseline, useMediaQuery } from '@mui/material';
import { registerSW } from 'virtual:pwa-register';
import App from './App.jsx';

registerSW({ immediate: true });

function Root() {
  const dark = useMediaQuery('(prefers-color-scheme: dark)');
  const theme = React.useMemo(() => createTheme({
    spacing: 4,
    palette: {
      mode: dark ? 'dark' : 'light',
      primary: { main: dark ? '#9ec5fe' : '#1f4e8c' },
      background: dark ? { default: '#12171f', paper: '#1a212c' } : { default: '#f6f4ef', paper: '#ffffff' },
    },
    shape: { borderRadius: 8 },
  }), [dark]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')).render(<React.StrictMode><Root /></React.StrictMode>);
