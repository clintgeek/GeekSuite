import { useAuth } from '@geeksuite/auth';
import { userKeyOf } from '../utils/experience.js';
import { openDevice } from './device.js';

/**
 * Opens this phone's store for whoever is signed in, before anything below
 * reads from it (so: during render). It is put away only when the server says
 * nobody is; a check that couldn't be made leaves it as it was.
 */
export default function DeviceOwner({ children = null }) {
  const { user, loading, isAuthenticated, connectionProblem } = useAuth();
  const key = userKeyOf(user);
  if (key) openDevice(key);
  else if (!loading && !isAuthenticated && !connectionProblem) openDevice(null);
  return children;
}
