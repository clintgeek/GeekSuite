import { useState, useEffect } from 'react';

/**
 * Is the browser online? That is all this answers.
 *
 * It says nothing about whether FitnessGeek can be reached; a shop's Wi-Fi is
 * "online" too. For that, offline/useKnownOffline.js.
 */
export const useOnlineStatus = () => {
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return { isOnline };
};

export default useOnlineStatus;
