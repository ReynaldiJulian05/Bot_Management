import { useState, type FormEvent } from 'react';
import {
  Bot,
  Check,
  Lock,
  ShieldCheck,
  Store,
  UserPlus,
} from 'lucide-react';
import { OWNER_ADMIN_EMAIL } from '../utils/rbacLogic';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AuthGateViewProps {
  isSigningInGoogle: boolean;
  authError: string;
  onGoogleSignIn: () => Promise<void>;
  onEmailPasswordLogin: (email: string, password: string) => Promise<void>;
  onRegisterPublicUser: (input: {
    displayName: string;
    email: string;
    password: string;
    whatsapp?: string;
    businessNote?: string;
  }) => Promise<void>;
}

export function AuthGateView({
  isSigningInGoogle,
  authError,
  onGoogleSignIn,
  onEmailPasswordLogin,
  onRegisterPublicUser,
}: AuthGateViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [businessNote, setBusinessNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await onEmailPasswordLogin(email, password);
      } else {
        await onRegisterPublicUser({
          displayName,
          email,
          password,
          whatsapp: whatsapp.trim() || undefined,
          businessNote: businessNote.trim() || undefined,
        });
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Primary Login / Public Registration Card */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                TSNChatbot Workspace
              </h1>
              <p className="text-xs text-slate-500">
                Sign in as Owner/Admin or register a public Store User account
              </p>
            </div>
          </div>

          {/* Google Sign-In Primary Entry */}
          <div className="space-y-2.5">
            <div className="w-full [&>button]:w-full [&>button]:justify-center [&>button]:py-2.5">
              <GoogleSignInButton
                onClick={() => {
                  setLocalError('');
                  void onGoogleSignIn();
                }}
                disabled={isSigningInGoogle || submitting}
                label={isSigningInGoogle ? 'Verifying Google account...' : 'Continue with Google'}
              />
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Verified <span className="font-mono text-slate-700">{OWNER_ADMIN_EMAIL}</span> automatically unlocks the full <strong>Owner / Admin Control Station</strong> and Google Drive sync. Any other Google account signs in strictly as a <strong>Store User</strong>.
            </p>
          </div>

          <div className="relative">
            <div className="absolute inset-0 flex items-center" aria-hidden="true">
              <div className="w-full border-t border-slate-200" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-white px-3 text-slate-400 font-medium">
                or use email &amp; password
              </span>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 border border-slate-200 rounded-lg p-1 bg-slate-50">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setLocalError('');
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setLocalError('');
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Register Public Account
            </button>
          </div>

          {displayedError && (
            <div
              role="alert"
              className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5 leading-relaxed"
            >
              {displayedError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Full Name / Store Operator Name
                </label>
                <input
                  id="auth-display-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g., Siti Rahma (Catalog Staff)"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'login' ? 'you@store.id' : 'staff@yourstore.id'}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Password {mode === 'register' && <span className="text-slate-400">(minimum 8 characters)</span>}
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>

            {mode === 'register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="auth-whatsapp"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    WhatsApp Contact <span className="text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="auth-whatsapp"
                    type="text"
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="+62 812-3456-7890"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="auth-business-note"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Store Role / Note <span className="text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="auth-business-note"
                    type="text"
                    value={businessNote}
                    onChange={(e) => setBusinessNote(e.target.value)}
                    placeholder="e.g., Stock & Social Media Admin"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || isSigningInGoogle}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {mode === 'login' ? (
                <>
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  {submitting ? 'Signing in...' : 'Sign In to Workspace'}
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  {submitting ? 'Creating Store User Account...' : 'Create Public Store User Account'}
                </>
              )}
            </button>

            {mode === 'register' && (
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Public registration always creates a standard <strong>Store User</strong> account and archives a sanitized profile record (no password stored) into the <span className="font-mono">Accounts/</span> Drive directory. Admin/Owner tools remain strictly locked to <span className="font-mono">{OWNER_ADMIN_EMAIL}</span>.
              </p>
            )}
          </form>
        </section>

        {/* Right: Role Capability Matrix */}
        <aside className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Owner / Admin Access
                </h2>
                <p className="text-xs font-mono text-indigo-700 mt-0.5">
                  {OWNER_ADMIN_EMAIL} only
                </p>
              </div>
            </div>
            <ul className="space-y-2 text-xs text-slate-600">
              {[
                'Main Control Station, Global KPIs & Bulk Bot Controls',
                'Account Management (assign stores, suspend or remove users)',
                'Store Analytics, PDF/CSV Reports & Customer CRM',
                'Discord Bot Tokens, Webhooks & Webhook Debugger',
                'Google Drive Cloud Admin (AppStorage, Logs, UserData, Backups, Accounts)',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <Store className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Store User Access (Public Registration)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  All other registered &amp; Google accounts
                </p>
              </div>
            </div>
            <ul className="space-y-2 text-xs text-slate-600">
              {[
                'Check & update product stock levels and low-stock thresholds',
                'Add new items, inline rapid editing & bulk CSV inventory upload',
                'Manage social media & marketplace links (WhatsApp, Instagram, Shopee, Tokopedia)',
                'Configure store payment methods, hours & delivery zones',
                'Test customer flows in Discord Bot Simulator & track shipments',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
