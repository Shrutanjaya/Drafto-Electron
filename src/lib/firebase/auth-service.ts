import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  User,
  updateProfile,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  GoogleAuthProvider,
  signInWithCredential,
} from 'firebase/auth';
import { 
  doc, 
  setDoc, 
  getDoc, 
  deleteDoc, 
  updateDoc, 
  serverTimestamp,
  onSnapshot,
  Unsubscribe
} from 'firebase/firestore';
import { clearSignaturesOnSignOut } from '@/lib/signature-storage';
import { auth, db } from './config';

// Types
export interface UserSession {
  deviceId: string;
  deviceInfo: {
    os: string;
    hostname: string;
    appVersion: string;
  };
  ipAddress: string;
  loginTime: Date;
  lastHeartbeat: Date;
  isActive: boolean;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  createdAt: Date;
}

// Generate unique device ID
// In Electron, you can use machine-id from the main process
// For now, we'll use a combination of browser fingerprint
export function generateDeviceId(): string {
  // This will be replaced with actual device ID from Electron
  const stored = localStorage.getItem('deviceId');
  if (stored) return stored;
  
  const deviceId = `web-${Date.now()}-${Math.random().toString(36).substring(7)}`;
  localStorage.setItem('deviceId', deviceId);
  return deviceId;
}

// Get friendly device info (avoids raw "Win32" / "localhost" labels)
export function getDeviceInfo() {
  const el = typeof window !== 'undefined' ? (window as any).electron : undefined;
  const rawPlatform = (typeof navigator !== 'undefined' ? navigator.platform : '') || '';
  const friendlyOs =
    el?.osName ||
    (/win/i.test(rawPlatform) ? 'Windows'
      : /mac/i.test(rawPlatform) ? 'macOS'
      : /linux/i.test(rawPlatform) ? 'Linux'
      : rawPlatform || 'Desktop');
  const rawHost = el?.hostname || (typeof window !== 'undefined' ? window.location.hostname : '');
  const hostname = rawHost && rawHost !== 'localhost' && rawHost !== '127.0.0.1' ? rawHost : '';
  return {
    os: friendlyOs,
    hostname,
    appVersion: '3.0.5',
  };
}

// Get IP address (simplified - in production, call a service)
async function getIpAddress(): Promise<string> {
  try {
    const response = await fetch('https://api.ipify.org?format=json');
    const data = await response.json();
    return data.ip;
  } catch (error) {
    console.error('Error getting IP:', error);
    return 'unknown';
  }
}

// Authentication Service
export class AuthService {
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private sessionUnsubscribe: Unsubscribe | null = null;
  private tokenValidationInterval: NodeJS.Timeout | null = null;

  /**
   * Sign up a new user
   */
  async signUp(email: string, password: string, displayName: string): Promise<User> {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const user = userCredential.user;

    // Update profile with display name
    await updateProfile(user, { displayName });

    // Create user profile in Firestore
    await setDoc(doc(db, 'users', user.uid), {
      email: user.email,
      displayName,
      createdAt: serverTimestamp(),
    });

    return user;
  }

  /**
   * Sign in with Google via IPC-obtained tokens (PKCE desktop flow)
   */
  async signInWithGoogleCredential(idToken: string, accessToken: string): Promise<User> {
    const credential = GoogleAuthProvider.credential(idToken, accessToken);
    const userCredential = await signInWithCredential(auth, credential);
    const user = userCredential.user;

    // Upsert Firestore profile
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        email: user.email,
        displayName: user.displayName || user.email,
        createdAt: serverTimestamp(),
      });
    }

    // Device-seat registration + lifecycle are handled by the auth hook.
    return user;
  }

  /**
   * Sign in with email and password
   * Enforces single-device login
   */
  async signIn(email: string, password: string): Promise<{ user: User; wasForceLogout: boolean }> {
    // Authenticate only. Device-seat registration and lifecycle (heartbeat,
    // real-time enforcement, token validation) are handled by the auth hook once
    // the auth state resolves — so they also run on app reload, not just here.
    const userCredential = await signInWithEmailAndPassword(auth, email, password);
    return { user: userCredential.user, wasForceLogout: false };
  }

  /**
   * Sign out current user
   */
  async signOut(): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;

    // Stop heartbeat
    this.stopHeartbeat();

    // Stop periodic validation
    this.stopPeriodicValidation();

    // Stop listening to session changes
    if (this.sessionUnsubscribe) {
      this.sessionUnsubscribe();
      this.sessionUnsubscribe = null;
    }

    // Note: the current device's seat is released by the auth hook (which knows
    // the device id) before this is called.

    // Clear any locally cached advocate/AoR signatures so they never leak across
    // accounts on a shared chamber computer.
    clearSignaturesOnSignOut();

    // Sign out from Firebase Auth
    await firebaseSignOut(auth);
  }

  /**
   * Start heartbeat to keep session alive
   * Updates every 10 minutes
   */
  private startHeartbeat(userId: string) {
    // Clear any existing heartbeat
    this.stopHeartbeat();

    // Update immediately
    this.updateHeartbeat(userId);

    // Update every 10 minutes (600 seconds)
    this.heartbeatInterval = setInterval(() => {
      this.updateHeartbeat(userId);
    }, 10 * 60 * 1000);
  }

  /**
   * Stop heartbeat interval
   */
  private stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Update heartbeat timestamp
   */
  private async updateHeartbeat(userId: string) {
    try {
      const sessionRef = doc(db, 'sessions', userId);
      await updateDoc(sessionRef, {
        lastHeartbeat: serverTimestamp(),
      });
    } catch (error) {
      console.error('Error updating heartbeat:', error);
    }
  }

  /**
   * Listen to session changes for force logout
   */
  private listenToSessionChanges(userId: string, currentDeviceId: string) {
    const sessionRef = doc(db, 'sessions', userId);
    
    this.sessionUnsubscribe = onSnapshot(sessionRef, (snapshot) => {
      if (!snapshot.exists()) {
        // Session deleted, force logout
        this.forceLogout();
        return;
      }

      const session = snapshot.data() as UserSession;
      
      // If session is for a different device, we've been logged out
      if (session.deviceId !== currentDeviceId) {
        this.forceLogout();
      }
    });
  }

  /**
   * Force logout (called when logged in from another device)
   */
  private async forceLogout() {
    this.stopHeartbeat();
    if (this.sessionUnsubscribe) {
      this.sessionUnsubscribe();
      this.sessionUnsubscribe = null;
    }
    
    // Don't delete session (already done by new login)
    await firebaseSignOut(auth);
    
    // Notify user (you can use a toast or modal)
    window.dispatchEvent(new CustomEvent('force-logout', {
      detail: { reason: 'Logged in from another device' }
    }));
  }

  /**
   * Listen to auth state changes
   */
  onAuthStateChanged(callback: (user: User | null) => void): Unsubscribe {
    return onAuthStateChanged(auth, callback);
  }

  /**
   * Get current user
   */
  getCurrentUser(): User | null {
    return auth.currentUser;
  }

  /**
   * Send password reset email
   */
  async resetPassword(email: string): Promise<void> {
    await sendPasswordResetEmail(auth, email);
  }

  /**
   * Update user password (requires recent authentication)
   */
  async updatePassword(currentPassword: string, newPassword: string): Promise<void> {
    const user = auth.currentUser;
    if (!user || !user.email) {
      throw new Error('No user logged in');
    }

    // Re-authenticate user
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);

    // Update password
    await updatePassword(user, newPassword);
  }

  /**
   * Update user profile
   */
  async updateProfile(displayName: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('No user logged in');
    }

    await updateProfile(user, { displayName });
    
    // Update in Firestore
    await updateDoc(doc(db, 'users', user.uid), {
      displayName,
    });
  }

  /**
   * Get user profile from Firestore
   */
  async getUserProfile(userId: string): Promise<UserProfile | null> {
    const userDoc = await getDoc(doc(db, 'users', userId));
    if (!userDoc.exists()) return null;
    
    const data = userDoc.data();
    return {
      uid: userId,
      email: data.email,
      displayName: data.displayName,
      createdAt: data.createdAt?.toDate(),
    };
  }

  /**
   * Check if user has an active session
   */
  async hasActiveSession(userId: string): Promise<boolean> {
    const sessionDoc = await getDoc(doc(db, 'sessions', userId));
    if (!sessionDoc.exists()) return false;
    
    const session = sessionDoc.data() as UserSession;
    return session.isActive;
  }

  /**
   * Validate user token by forcing a refresh.
   * Only returns `{ valid: false }` on authoritative revocation/account-status
   * errors so courtroom Wi-Fi drops, captive portals, or transient Firebase
   * hiccups NEVER kick a paying lawyer out mid-draft.
   */
  async validateToken(): Promise<{ valid: boolean; offline?: boolean; error?: string }> {
    try {
      const user = auth.currentUser;
      if (!user) {
        return { valid: false, error: 'No user logged in' };
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { valid: true, offline: true };
      }

      // Force token refresh - this will fail if user is disabled or deleted
      await user.getIdToken(true);
      
      return { valid: true };
    } catch (error: any) {
      const code = String(error?.code || '');

      // Authoritative revocation codes only:
      if (code === 'auth/user-disabled') {
        return { valid: false, error: 'Your account has been disabled' };
      }
      if (code === 'auth/user-not-found') {
        return { valid: false, error: 'Your account no longer exists' };
      }
      if (
        (code === 'auth/invalid-user-token' || code === 'auth/user-token-expired') &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        return { valid: false, error: 'Your session has expired. Please log in again.' };
      }

      // Transient network, captive-portal, rate-limit, or unknown errors:
      // fail OPEN so offline/courtroom drafting is never interrupted.
      console.warn('[Auth] Transient error during token validation - allowing offline work:', code || error?.message);
      return { valid: true, offline: true };
    }
  }

  /**
   * Start periodic token validation (every 5 minutes)
   * This checks if the user account is still enabled
   */
  startPeriodicValidation() {
    // Stop any existing validation
    this.stopPeriodicValidation();

    // Validate immediately
    this.performPeriodicValidation();

    // Validate every 5 minutes (300,000 milliseconds)
    this.tokenValidationInterval = setInterval(() => {
      this.performPeriodicValidation();
    }, 5 * 60 * 1000);

    console.log('[Auth] Started periodic token validation (every 5 minutes)');
  }

  /**
   * Stop periodic token validation
   */
  stopPeriodicValidation() {
    if (this.tokenValidationInterval) {
      clearInterval(this.tokenValidationInterval);
      this.tokenValidationInterval = null;
      console.log('[Auth] Stopped periodic token validation');
    }
  }

  /**
   * Best-effort silent save of any open dirty project before a forced sign-out.
   */
  private saveProjectBeforeLogout(): Promise<void> {
    if (typeof window === 'undefined') return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };
      const timer = setTimeout(done, 3000);
      const detail: { handled: boolean; callback?: (ok: boolean) => void } = {
        handled: false,
        callback: () => done(),
      };
      window.dispatchEvent(new CustomEvent('drafto-save-project', { detail }));
      if (!detail.handled) done();
    });
  }

  /**
   * Perform the actual validation check
   */
  private async performPeriodicValidation() {
    const result = await this.validateToken();
    
    if (!result.valid && result.error !== 'No user logged in') {
      console.error('[Auth] Periodic validation failed:', result.error);

      // Protect any unsaved edits before terminating the session
      await this.saveProjectBeforeLogout();

      // Force logout
      this.stopPeriodicValidation();
      this.stopHeartbeat();
      await firebaseSignOut(auth);
      
      // Notify user
      window.dispatchEvent(new CustomEvent('force-logout', {
        detail: { reason: result.error || 'Your session is no longer valid' }
      }));
    } else if (result.valid && !result.offline) {
      console.log('[Auth] Periodic validation passed');
    }
  }
}

// Export singleton instance
export const authService = new AuthService();
