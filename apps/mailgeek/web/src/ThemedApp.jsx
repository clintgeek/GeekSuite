import React from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { CssBaseline } from '@mui/material';
import { useThemeMode } from '@geeksuite/user';
import { GeekUpdateIndicator } from '@geeksuite/ui';
import { createMailTheme } from './theme/theme.js';
import { airmail } from './theme/airmail.js';

/**
 * The browser's own chrome (a phone's status bar, the installed app's title
 * bar) takes the paper colour of the mode on screen. index.html can only
 * follow the phone's setting; the app follows the suite's, and the two can
 * differ (F25), so the one tag is rewritten whenever the mode changes.
 */
export function setThemeColor(mode, doc = document) {
  const color = airmail[mode === 'dark' ? 'dark' : 'light'].paper;
  const tags = [...doc.querySelectorAll('meta[name="theme-color"]')];
  const tag = tags[0] || doc.head.appendChild(Object.assign(doc.createElement('meta'), { name: 'theme-color' }));
  tags.slice(1).forEach((extra) => extra.remove());
  tag.removeAttribute('media');
  tag.setAttribute('content', color);
  return color;
}

/** Light or dark is the suite's setting (the account, the `geek_theme` cookie), not the phone's. */
export default function ThemedApp({ children }) {
  const { theme: mode } = useThemeMode();
  const theme = React.useMemo(() => createMailTheme(mode), [mode]);
  React.useEffect(() => { setThemeColor(mode); }, [mode]);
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

