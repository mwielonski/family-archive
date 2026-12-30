/// <reference types="vite/client" />
import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
  signOut,
  onIdTokenChanged,
  type Auth,
} from 'firebase/auth';

const EMAIL_STORAGE_KEY = 'familytree_email_link_pending';

function getFirebaseConfig() {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY as string | undefined;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined;
  if (!apiKey || !authDomain || !projectId) return null;
  return { apiKey, authDomain, projectId };
}

export function isProductionAuthEnabled(): boolean {
  return getFirebaseConfig() !== null;
}

let cachedAuth: Auth | null = null;

function ensureAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const cfg = getFirebaseConfig();
  if (!cfg) {
    throw new Error('Firebase Identity Platform is not configured in this build.');
  }
  const app: FirebaseApp = getApps().length ? getApps()[0] : initializeApp(cfg);
  cachedAuth = getAuth(app);
  return cachedAuth;
}

export async function signInWithGoogle(): Promise<string> {
  const auth = ensureAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user.getIdToken();
}

export async function signInWithEmailPassword(email: string, password: string): Promise<string> {
  const auth = ensureAuth();
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user.getIdToken();
}

export async function createAccountWithEmailPassword(email: string, password: string): Promise<string> {
  const auth = ensureAuth();
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  return cred.user.getIdToken();
}

export async function sendEmailMagicLink(email: string): Promise<void> {
  const auth = ensureAuth();
  const actionCodeSettings = {
    url: window.location.origin,
    handleCodeInApp: true,
  };
  await sendSignInLinkToEmail(auth, email.trim(), actionCodeSettings);
  window.localStorage.setItem(EMAIL_STORAGE_KEY, email.trim());
}

export async function completeEmailLinkIfPresent(): Promise<boolean> {
  if (!isProductionAuthEnabled()) return false;
  const auth = ensureAuth();
  if (!isSignInWithEmailLink(auth, window.location.href)) return false;
  let email = window.localStorage.getItem(EMAIL_STORAGE_KEY);
  if (!email) {
    email = window.prompt('Please confirm the email address you used to request the sign-in link:') || '';
  }
  if (!email) return false;
  await signInWithEmailLink(auth, email.trim(), window.location.href);
  window.localStorage.removeItem(EMAIL_STORAGE_KEY);
  // Strip Firebase query parameters cleanly
  window.history.replaceState({}, document.title, window.location.pathname);
  return true;
}

export async function signOutFirebase(): Promise<void> {
  if (!isProductionAuthEnabled()) return;
  const auth = ensureAuth();
  await signOut(auth);
}

export function subscribeFirebaseIdToken(onToken: (token: string | null) => void): () => void {
  if (!isProductionAuthEnabled()) {
    return () => {};
  }
  const auth = ensureAuth();
  return onIdTokenChanged(auth, async (user) => {
    if (!user) {
      onToken(null);
      return;
    }
    try {
      const token = await user.getIdToken();
      onToken(token);
    } catch {
      onToken(null);
    }
  });
}
