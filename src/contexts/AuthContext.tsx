import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { ALL_FEATURE_KEYS } from '../config/plans';
import {
  auth,
  db,
  formatFirebaseAuthError,
  googleBasicProvider,
  logFirestoreListenerError,
  OperationType,
} from '../lib/firebase';
import {
  ActivationRequestDoc,
  activateFreeAdPlan,
  AdminNotificationDoc,
  ensureUserAccount,
  isBootstrappedAdminEmail,
  UserAccountDoc,
} from '../services/accountService';
import { WorkspaceMode } from '../types/pdf';

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  account: UserAccountDoc | null;
  accountLoading: boolean;
  isAdmin: boolean;
  isActiveUser: boolean;
  allowedFeatures: WorkspaceMode[];
  userRequests: ActivationRequestDoc[];
  unreadAdminNotifications: AdminNotificationDoc[];
  signInWithGoogle: () => Promise<User | null>;
  activateFreePlan: () => Promise<UserAccountDoc | null>;
  signOutAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [account, setAccount] = useState<UserAccountDoc | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [userRequests, setUserRequests] = useState<ActivationRequestDoc[]>([]);
  const [unreadAdminNotifications, setUnreadAdminNotifications] = useState<AdminNotificationDoc[]>(
    []
  );
  const [isDelegatedAdmin, setIsDelegatedAdmin] = useState(false);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setAccount(null);
        setAccountLoading(false);
        setUserRequests([]);
        setUnreadAdminNotifications([]);
        setIsDelegatedAdmin(false);
        return;
      }

      setAccountLoading(true);
      try {
        const ensured = await ensureUserAccount(user);
        setAccount((prev) => {
          if (
            prev &&
            prev.uid === ensured.uid &&
            prev.accountStatus === 'active' &&
            ensured.accountStatus !== 'active'
          ) {
            return prev;
          }
          return ensured;
        });
      } catch (err) {
        console.error('Failed to ensure user account:', err);
      } finally {
        setAccountLoading(false);
      }
    });

    return unsubAuth;
  }, []);

  const uid = firebaseUser?.uid ?? null;
  const isBootAdmin = isBootstrappedAdminEmail(firebaseUser?.email) && !!firebaseUser?.emailVerified;

  // Check delegated admin entry if not bootstrapped admin
  useEffect(() => {
    if (!authReady || !uid || isBootAdmin) {
      setIsDelegatedAdmin(false);
      return;
    }

    const adminRef = doc(db, 'admins', uid);
    const unsub = onSnapshot(
      adminRef,
      (snap) => {
        setIsDelegatedAdmin(snap.exists());
      },
      () => {
        // Non-admin user simply has no admin doc
        setIsDelegatedAdmin(false);
      }
    );

    return unsub;
  }, [authReady, uid, isBootAdmin]);

  // Live listener on current user's account doc so activation unlocks immediately in real time
  useEffect(() => {
    if (!authReady || !uid) return;
    const path = `users/${uid}`;
    const userRef = doc(db, 'users', uid);

    const unsub = onSnapshot(
      userRef,
      (snap) => {
        if (snap.exists()) {
          setAccount(snap.data() as UserAccountDoc);
        }
        setAccountLoading(false);
      },
      (error) => {
        setAccountLoading(false);
        logFirestoreListenerError(error, OperationType.GET, path);
      }
    );

    return unsub;
  }, [authReady, uid]);

  // Live listener on current user's own activation requests
  useEffect(() => {
    if (!authReady || !uid) {
      setUserRequests([]);
      return;
    }
    const path = 'activationRequests';
    const q = query(
      collection(db, path),
      where('userId', '==', uid),
      limit(25)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as ActivationRequestDoc)
          .sort((a, b) => {
            const bt = typeof b.createdAt?.toMillis === 'function' ? b.createdAt.toMillis() : 0;
            const at = typeof a.createdAt?.toMillis === 'function' ? a.createdAt.toMillis() : 0;
            return bt - at;
          });
        setUserRequests(items);
      },
      (error) => {
        logFirestoreListenerError(error, OperationType.LIST, path);
      }
    );

    return unsub;
  }, [authReady, uid]);

  const isAdmin = isBootAdmin || isDelegatedAdmin || account?.role === 'admin';

  // Live listener on unread admin notifications when admin is logged in
  useEffect(() => {
    if (!authReady || !uid || !isAdmin) {
      setUnreadAdminNotifications([]);
      return;
    }
    const path = 'adminNotifications';
    const q = query(
      collection(db, path),
      where('read', '==', false),
      limit(50)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as AdminNotificationDoc)
          .sort((a, b) => {
            const bt = typeof b.createdAt?.toMillis === 'function' ? b.createdAt.toMillis() : 0;
            const at = typeof a.createdAt?.toMillis === 'function' ? a.createdAt.toMillis() : 0;
            return bt - at;
          });
        setUnreadAdminNotifications(items);
      },
      (error) => {
        logFirestoreListenerError(error, OperationType.LIST, path);
      }
    );

    return unsub;
  }, [authReady, uid, isAdmin]);

  const signInWithGoogle = useCallback(async () => {
    try {
      const result = await signInWithPopup(auth, googleBasicProvider);
      return result.user;
    } catch (error) {
      throw new Error(formatFirebaseAuthError(error));
    }
  }, []);

  const activateFreePlan = useCallback(async () => {
    try {
      let targetUser = auth.currentUser ?? firebaseUser;
      if (!targetUser) {
        const result = await signInWithPopup(auth, googleBasicProvider);
        targetUser = result.user;
        setFirebaseUser(targetUser);
      }
      if (!targetUser) return null;

      const updated = await activateFreeAdPlan(targetUser);
      setAccount(updated);
      setAccountLoading(false);
      return updated;
    } catch (error) {
      throw new Error(formatFirebaseAuthError(error));
    }
  }, [firebaseUser]);

  const signOutAccount = useCallback(async () => {
    await signOut(auth);
  }, []);

  const isActiveUser = isAdmin || account?.accountStatus === 'active';
  const allowedFeatures: WorkspaceMode[] = isAdmin
    ? ALL_FEATURE_KEYS
    : account?.accountStatus === 'active'
    ? account.allowedFeatures ?? []
    : [];

  return (
    <AuthContext.Provider
      value={{
        authReady,
        firebaseUser,
        account,
        accountLoading,
        isAdmin,
        isActiveUser,
        allowedFeatures,
        userRequests,
        unreadAdminNotifications,
        signInWithGoogle,
        activateFreePlan,
        signOutAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
