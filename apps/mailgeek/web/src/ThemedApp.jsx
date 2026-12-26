import React from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { CssBaseline } from '@mui/material';
import { useThemeMode } from '@geeksuite/user';
import { GeekUpdateIndicator } from '@geeksuite/ui';
import { createMailTheme } from './theme/theme.js';

/** Light or dark is the suite's setting (the account, the `geek_theme` cookie), not the phone's. */
export default function ThemedApp({ children }) {
  const { theme: mode } = useThemeMode();
  const theme = React.useMemo(() => createMailTheme(mode), [mode]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {/* First open after a deploy: the old build draws, then the new worker
          reloads into the new one (PWA_STANDARD rows 5 + 6). This says so. */}
      <GeekUpdateIndicator />
      {children}
    </ThemeProvider>
  );
}

