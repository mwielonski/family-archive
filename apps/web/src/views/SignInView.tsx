import { useState } from 'react';
import { Lock, LogIn, UserPlus, Eye, EyeOff, Sun, Moon } from 'lucide-react';
import { getStoredTheme, toggleTheme, type ThemeMode } from '../lib/theme.js';
import { DEV_PERSONAS, type AuthPersona } from '../lib/api.js';
import {
  createAccountWithEmailPassword,
  isProductionAuthEnabled,
  signInWithEmailPassword,
  signInWithGoogle,
} from '../lib/firebase.js';

function friendlyAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password') || msg.includes('auth/user-not-found')) {
    return 'Incorrect email or password. If this is your first visit, choose "First time? Create password" above.';
  }
  if (msg.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists — switch to "Sign in" and enter your password.';
  }
  if (msg.includes('auth/weak-password')) {
    return 'Please choose a password with at least 6 characters.';
  }
  if (msg.includes('auth/invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (msg.includes('auth/too-many-requests')) {
    return 'Too many attempts — please wait a minute and try again.';
  }
  return msg || 'Sign-in failed. Please try again.';
}

export function SignInView({
  deniedReason,
  onSelectDevPersona,
  onProductionSignedIn,
}: {
  deniedReason?: string | null;
  onSelectDevPersona: (persona: AuthPersona) => void;
  onProductionSignedIn?: (token: string) => void;
}) {
  const prodAuth = isProductionAuthEnabled();
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());

  async function handleGoogle() {
    setBusy(true);
    setLocalError(null);
    try {
      const token = await signInWithGoogle();
      onProductionSignedIn?.(token);
    } catch (err) {
      setLocalError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setBusy(true);
    setLocalError(null);
    try {
      const token =
        emailMode === 'signup'
          ? await createAccountWithEmailPassword(email.trim(), password)
          : await signInWithEmailPassword(email.trim(), password);
      onProductionSignedIn?.(token);
    } catch (err) {
      setLocalError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 bg-[var(--bg)]">
      <button
        type="button"
        onClick={() => setTheme((prev) => toggleTheme(prev))}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        className="absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--dim)] hover:text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
      >
        {theme === 'dark' ? (
          <>
            <Sun className="h-3.5 w-3.5" /> Light
          </>
        ) : (
          <>
            <Moon className="h-3.5 w-3.5" /> Dark
          </>
        )}
      </button>
      <div className="card-surface w-full max-w-md p-8 text-center space-y-5">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Lock className="h-5 w-5" />
        </div>
        <div className="space-y-2">
          <h1 className="font-editorial text-2xl font-bold">Family Archive</h1>
          <p className="text-sm text-[var(--dim)]">
            {deniedReason
              ? deniedReason
              : 'This private family archive is invite-only. Sign in with Google or your invited email and password.'}
          </p>
        </div>

        {localError && (
          <div className="rounded-lg border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 px-3 py-2 text-xs text-[var(--status-danger)]">
            {localError}
          </div>
        )}

        {prodAuth ? (
          <div className="space-y-4 text-left">
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogle}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--text)] px-4 py-2.5 text-sm font-semibold text-[var(--bg)] hover:opacity-90 transition-opacity disabled:opacity-60 cursor-pointer"
            >
              <LogIn className="h-4 w-4" />
              {busy ? 'Signing in…' : 'Sign in with Google'}
            </button>

            <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-[var(--dim)]">
              <div className="h-px flex-1 bg-[var(--border)]" />
              <span>or email &amp; password</span>
              <div className="h-px flex-1 bg-[var(--border)]" />
            </div>

            <div className="grid grid-cols-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setEmailMode('signin');
                  setLocalError(null);
                }}
                className={`rounded-lg py-1.5 font-medium transition-colors cursor-pointer ${
                  emailMode === 'signin'
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                    : 'text-[var(--dim)] hover:text-[var(--text)]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmailMode('signup');
                  setLocalError(null);
                }}
                className={`rounded-lg py-1.5 font-medium transition-colors cursor-pointer ${
                  emailMode === 'signup'
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                    : 'text-[var(--dim)] hover:text-[var(--text)]'
                }`}
              >
                First time? Create password
              </button>
            </div>

            <form onSubmit={handleEmailPassword} className="space-y-2.5">
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your.email@example.com"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
              />
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={emailMode === 'signup' ? 'Choose a password (6+ characters)' : 'Password'}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] pl-3.5 pr-10 py-2 text-sm outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium hover:border-[var(--accent)] transition-colors disabled:opacity-60 cursor-pointer"
              >
                {emailMode === 'signup' ? (
                  <>
                    <UserPlus className="h-4 w-4 text-[var(--accent)]" />
                    {busy ? 'Creating account…' : 'Create password & enter archive'}
                  </>
                ) : (
                  <>
                    <LogIn className="h-4 w-4 text-[var(--accent)]" />
                    {busy ? 'Signing in…' : 'Sign in with email'}
                  </>
                )}
              </button>
              <p className="text-[11px] text-[var(--dim)] text-center">
                Use the exact email address you were invited with. Access is verified automatically.
              </p>
            </form>
          </div>
        ) : (
          <div className="panel-recessed p-4 space-y-2.5 text-left">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]">
              Local Dev Sign-In (Persona Switcher)
            </div>
            <div className="flex flex-col gap-2">
              {DEV_PERSONAS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectDevPersona(p)}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-left text-sm font-medium hover:border-[var(--accent)] transition-colors cursor-pointer"
                >
                  {p.label} <span className="text-xs text-[var(--dim)]">({p.email})</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
