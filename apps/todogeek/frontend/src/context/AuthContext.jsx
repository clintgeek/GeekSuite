import React from 'react';
import { AuthProvider as BaseAuthProvider, useAuth } from '@geeksuite/auth';
import { reset as resetUserStore } from '../utils/resetUserStore';
import { forgetTodoSavedCopy } from '../offline/savedCopy.js';

// Signing out leaves nothing of this person's on the device (OFFLINE_PLAN §3.1).
const handleLogout = () => {
  resetUserStore();
  forgetTodoSavedCopy().catch(() => {});
};

export const AuthProvider = ({ children }) => (
  <BaseAuthProvider appName="todogeek" onLogout={handleLogout}>
    {children}
  </BaseAuthProvider>
);

export { useAuth };