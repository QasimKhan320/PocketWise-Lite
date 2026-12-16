import { FormEvent, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api.ts';
import { BrandLogoMark } from './BrandLogoMark.tsx';
import { SetupStatus, UserProfile } from '../types.ts';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
  onProcessingChange?: (active: boolean, label?: string) => void;
}

type AuthMode = 'login' | 'register' | 'admin_login' | 'admin_setup' | 'admin_recovery';

export function AuthScreen({ onAuthenticated, onProcessingChange }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [monthlyIncomeInput, setMonthlyIncomeInput] = useState('120000');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminRecoveryPasscode, setAdminRecoveryPasscode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkingAdminMode, setCheckingAdminMode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedMonthlyIncome = /^\d+$/.test(monthlyIncomeInput.trim())
    ? Number(monthlyIncomeInput.trim())
    : 0;

  const previewTier =
    parsedMonthlyIncome > 350_000
      ? { tier: 'Private', limit: 10 }
      : parsedMonthlyIncome > 180_000
        ? { tier: 'Platinum', limit: 6 }
        : parsedMonthlyIncome > 80_000
          ? { tier: 'Classic/Gold', limit: 3 }
          : { tier: 'Basic', limit: 1 };

  useEffect(() => {
    apiRequest<SetupStatus>('/api/auth/setup-status')
      .then(setSetupStatus)
      .catch(() => {});
  }, []);

  const handleOpenAdminEntry = async () => {
    setError(null);
    setCheckingAdminMode(true);
    try {
      const latest = await apiRequest<SetupStatus>('/api/auth/setup-status');
      setSetupStatus(latest);
      setPassword('');
      setMode(latest.hasAdmin ? 'admin_login' : 'admin_setup');
    } catch {
      setMode(setupStatus?.hasAdmin ? 'admin_login' : 'admin_setup');
    } finally {
      setCheckingAdminMode(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const loaderLabel =
      mode === 'register'
        ? 'Setting up your account...'
        : mode === 'admin_setup'
          ? 'Creating administrator profile...'
          : mode === 'admin_recovery'
            ? 'Recovering administrator access...'
          : mode === 'admin_login'
            ? 'Opening admin workspace...'
            : 'Signing you in...';
    onProcessingChange?.(true, loaderLabel);

    try {
      if (mode === 'login') {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: { email, password, portal: 'customer' },
        });
        onAuthenticated(res.token, res.user);
      } else if (mode === 'register') {
        if (!/^\d+$/.test(monthlyIncomeInput.trim())) {
          throw new Error('Please enter your monthly income in whole PKR.');
        }
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
          method: 'POST',
          body: {
            name,
            email,
            password,
            monthlyIncomePKR: Number(monthlyIncomeInput.trim()),
          },
        });
        onAuthenticated(res.token, res.user);
      } else if (mode === 'admin_setup') {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/admin-setup', {
          method: 'POST',
          body: {
            name,
            email,
            password,
            role: 'Super Admin',
            adminPasscode: setupStatus?.passcodeConfigured ? adminPasscode : undefined,
          },
        });
        onAuthenticated(res.token, res.user);
      } else if (mode === 'admin_recovery') {
        const res = await apiRequest<{ token: string; user: UserProfile }>(
          '/api/auth/admin-recovery',
          {
            method: 'POST',
            body: {
              name,
              email,
              password,
              recoveryPasscode: adminRecoveryPasscode,
            },
          }
        );
        onAuthenticated(res.token, res.user);
      } else {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: { email, password, portal: 'admin' },
        });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
      onProcessingChange?.(false);
    }
  };

  const isAdminMode =
    mode === 'admin_login' || mode === 'admin_setup' || mode === 'admin_recovery';

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex flex-col lg:flex-row">
      {/* Left Narrative Panel — Warm Everyday Banking Story */}
      <div className="lg:w-1/2 bg-[#131A22] border-b lg:border-b-0 lg:border-r border-[#222C38] p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <BrandLogoMark size="md" />
            <span className="text-lg font-bold tracking-tight text-slate-100">PocketWise Lite</span>
          </div>
          <div className="mt-14 lg:mt-20 max-w-xl">
            <p className="text-xs font-medium text-emerald-400 tracking-wide mb-3">
              Everyday Personal Banking
            </p>
            <h1 className="text-3xl lg:text-4xl font-bold text-slate-100 tracking-tight leading-tight text-balance">
              Keep your household money calm, organized, and easy to follow.
            </h1>
            <p className="mt-4 text-base text-slate-400 leading-relaxed">
              Whether you are setting aside groceries for the week, giving your children a safe allowance of their own, or paying monthly bills on time, everything sits clearly in one place without guesswork.
            </p>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-[#222C38] grid grid-cols-1 sm:grid-cols-3 gap-6">
          <div>
            <div className="text-xs font-medium text-slate-500">Family Sharing</div>
            <div className="mt-1 text-sm font-medium text-slate-200">
              Separate allowance access for dependents
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Monthly Calm</div>
            <div className="mt-1 text-sm font-medium text-slate-200">
              Bills, groceries &amp; savings kept apart
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Always Clear</div>
            <div className="mt-1 text-sm font-medium text-emerald-400">
              Every rupee accounted for
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Card */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-[#131A22] border border-[#222C38] rounded-xl p-7 sm:p-8">
          {!isAdminMode ? (
            <div className="flex items-center gap-1 p-1 bg-[#0F141B] border border-[#222C38] rounded-lg mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'login'
                    ? 'bg-[#1D2733] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'register'
                    ? 'bg-[#1D2733] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Create Account
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 mb-6 pb-4 border-b border-[#222C38]">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {mode === 'admin_setup'
                    ? 'First-Time Admin Setup'
                    : mode === 'admin_recovery'
                      ? 'Admin Account Recovery'
                      : 'Administrator Portal'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode(mode === 'admin_recovery' ? 'admin_login' : 'login');
                  setError(null);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {mode === 'admin_recovery' ? 'Back to Admin Sign In' : 'Customer Sign In'}
              </button>
            </div>
          )}

          <h2 className="text-xl font-semibold text-slate-100">
            {mode === 'login' && 'Welcome back'}
            {mode === 'register' && 'Create your account'}
            {mode === 'admin_login' && 'Sign in as Administrator'}
            {mode === 'admin_setup' && 'Create Administrator Account'}
            {mode === 'admin_recovery' && 'Recover Administrator Access'}
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            {mode === 'login' &&
              'Sign in with your personal email or a family sub-account login.'}
            {mode === 'register' &&
              'It takes less than a minute to open your personal PKR account.'}
            {mode === 'admin_login' &&
              'Access customer approvals, account governance, feedback tickets, and admin team controls.'}
            {mode === 'admin_setup' &&
              'No administrator exists in the database yet. Set up the founding admin account below.'}
            {mode === 'admin_recovery' &&
              'Create an additional full-access administrator using the server recovery passcode. Existing administrator accounts are not changed or removed.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-5 px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/35 text-sm text-red-300"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {(mode === 'register' || mode === 'admin_setup' || mode === 'admin_recovery') && (
              <div>
                <label htmlFor="auth-name" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Full Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={mode !== 'register' ? 'Operations Lead' : 'Ayesha Khan'}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium text-slate-300 mb-1.5">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={
                  mode === 'admin_setup' || mode === 'admin_login' || mode === 'admin_recovery'
                    ? 'admin@pocketwise.pk'
                    : 'you@example.com'
                }
                className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {mode === 'register' && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="auth-income" className="block text-sm font-medium text-slate-300">
                    Monthly Income (PKR)
                  </label>
                  <span className="text-xs font-mono text-emerald-400">
                    {previewTier.tier} ({previewTier.limit} sub-acc)
                  </span>
                </div>
                <input
                  id="auth-income"
                  type="number"
                  required
                  min={0}
                  step={1}
                  value={monthlyIncomeInput}
                  onChange={(e) => setMonthlyIncomeInput(e.target.value)}
                  placeholder="e.g. 120000"
                  className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <p className="mt-1.5 text-[11px] text-slate-400">
                  Helps set your starting membership level: Basic (0–80k), Classic/Gold (80k–180k), Platinum (180k–350k), Private (350k+).
                </p>
              </div>
            )}

            <div>
              <label htmlFor="auth-password" className="block text-sm font-medium text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-200 rounded-md cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'admin_setup' && setupStatus?.passcodeConfigured && (
              <div>
                <label htmlFor="auth-passcode" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Admin Setup Passcode
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    id="auth-passcode"
                    type="password"
                    required
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    placeholder="Enter server ADMIN_SETUP_PASSCODE"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            )}

            {mode === 'admin_recovery' && (
              <div>
                <label
                  htmlFor="auth-recovery-passcode"
                  className="block text-sm font-medium text-slate-300 mb-1.5"
                >
                  Admin Recovery Passcode
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    id="auth-recovery-passcode"
                    type="password"
                    required
                    minLength={32}
                    value={adminRecoveryPasscode}
                    onChange={(e) => setAdminRecoveryPasscode(e.target.value)}
                    placeholder="Enter configured 32+ character passcode"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>
                {submitting
                  ? 'Processing...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Account'
                      : mode === 'admin_setup'
                        ? 'Create Admin Account'
                        : mode === 'admin_recovery'
                          ? 'Create Recovery Admin'
                          : 'Sign In as Admin'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {mode === 'login' && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  disabled={checkingAdminMode}
                  onClick={() => void handleOpenAdminEntry()}
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  {checkingAdminMode ? 'Checking admin status...' : 'Login as Admin'}
                </button>
              </div>
            )}
            {mode === 'admin_login' && setupStatus?.recoveryConfigured && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setPassword('');
                    setMode('admin_recovery');
                  }}
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  Forgot admin password? Create a recovery admin
                </button>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
