import React from 'react';
import { Chip, Snackbar, Alert } from '@mui/material';
import { CloudOff as OfflineIcon } from '@mui/icons-material';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.js';
import { useOfflineSaidElsewhere } from './offlineVoice.js';

/**
 * Says so when there's no signal, and says what that means: food is kept on
 * the phone and sent later (offline/foodQueue.js), and nothing else is. An
 * edit of something already logged, a weight and a ticked dose all need a
 * connection, so the banner says that too. It closes after a few seconds; the
 * chip stays.
 *
 * It says nothing while a screen is saying it itself (offlineVoice.js): the
 * add-food sheet has its own "No signal" line right under the button, and the
 * banner used to sit on top of it saying the same thing again.
 */
export const OFFLINE_BANNER = 'You’re offline. Food you add is kept and sent later. Anything else needs a connection.';
export const OFFLINE_CHIP = 'Offline. Food is sent later';

const OfflineIndicator = () => {
  const { isOnline } = useOnlineStatus();
  const [showNotification, setShowNotification] = React.useState(false);

  React.useEffect(() => {
    setShowNotification(!isOnline);
  }, [isOnline]);

  const saidElsewhere = useOfflineSaidElsewhere();

  if (isOnline || saidElsewhere) return null;

  return (
    <>
      <Chip
        role="status"
        data-testid="offline-chip"
        icon={<OfflineIcon />}
        label={OFFLINE_CHIP}
        color="warning"
        size="small"
        sx={{
          position: 'fixed',
          top: 70,
          right: 16,
          zIndex: 1300,
          boxShadow: '0 8px 24px rgba(16, 24, 40, 0.12)',
          border: (t) => `1px solid ${t.palette.divider}`,
          borderRadius: 999,
          fontWeight: 700,
        }}
      />

      <Snackbar
        open={showNotification}
        autoHideDuration={8000}
        onClose={() => setShowNotification(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          onClose={() => setShowNotification(false)}
          severity="warning"
          icon={<OfflineIcon />}
          sx={{ width: '100%' }}
        >
          {OFFLINE_BANNER}
        </Alert>
      </Snackbar>
    </>
  );
};

export default OfflineIndicator;
