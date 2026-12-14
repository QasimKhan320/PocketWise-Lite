import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  KeyRound,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import {
  MembershipTier,
  ServiceRequestItem,
  UserProfile,
} from '../types.ts';

interface ProfileViewProps {
  token: string;
  onUserProfileLoaded: (user: UserProfile) => void;
  onToast: (msg: string) => void;
}

const TIER_DETAILS: Array<{
  tier: MembershipTier;
  incomeBand: string;
  subLimit: number;
}> = [
  { tier: 'Basic', incomeBand: 'PKR 0 – 80,000 / mo', subLimit: 1 },
  { tier: 'Classic/Gold', incomeBand: 'PKR 80,001 – 180,000 / mo', subLimit: 3 },
  { tier: 'Platinum', incomeBand: 'PKR 180,001 – 350,000 / mo', subLimit: 6 },
  { tier: 'Private', incomeBand: 'PKR 350,001+ / mo', subLimit: 10 },
];

const TIER_ORDER: MembershipTier[] = ['Basic', 'Classic/Gold', 'Platinum', 'Private'];

export function ProfileView({ token, onUserProfileLoaded, onToast }: ProfileViewProps) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [requests, setRequests] = useState<ServiceRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedAcc, setCopiedAcc] = useState(false);

  // Password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Upgrade membership request form
  const [requestedTier, setRequestedTier] = useState<MembershipTier>('Classic/Gold');
  const [proposedIncome, setProposedIncome] = useState('');
  const [upgradeReason, setUpgradeReason] = useState('');
  const [submittingUpgrade, setSubmittingUpgrade] = useState(false);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);

  // Disable main account form
  const [disablePassword, setDisablePassword] = useState('');
  const [disableReason, setDisableReason] = useState('');
  const [submittingDisable, setSubmittingDisable] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        profile: UserProfile;
        requests: ServiceRequestItem[];
      }>('/api/profile', { token });
      setProfile(res.profile);
      setRequests(res.requests);
      onUserProfileLoaded(res.profile);

      const curIdx = TIER_ORDER.indexOf(res.profile.membershipTier);
      const nextTier = TIER_ORDER[curIdx + 1];
      if (nextTier) {
        setRequestedTier(nextTier);
      }
      setProposedIncome(String(res.profile.monthlyIncomePKR || 0));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load profile.');
    } finally {
      setLoading(false);
    }
  }, [token, onUserProfileLoaded, onToast]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleCopyAccountNumber = async () => {
    if (!profile?.accountNumber) return;
    try {
      await navigator.clipboard.writeText(profile.accountNumber);
      setCopiedAcc(true);
      setTimeout(() => setCopiedAcc(false), 1800);
    } catch {
      setCopiedAcc(false);
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await apiRequest('/api/profile/password', {
        method: 'PATCH',
        token,
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onToast('Password updated successfully.');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleUpgradeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setUpgradeError(null);
    if (!/^\d+$/.test(proposedIncome.trim())) {
      setUpgradeError('Enter your updated monthly income in integer PKR.');
      return;
    }
    setSubmittingUpgrade(true);
    try {
      await apiRequest('/api/profile/requests/membership', {
        method: 'POST',
        token,
        body: {
          requestedTier,
          proposedMonthlyIncomePKR: Number(proposedIncome.trim()),
          reason: upgradeReason.trim(),
        },
      });
      setUpgradeReason('');
      onToast('Membership upgrade request submitted for administrator review.');
      await loadProfile();
    } catch (err) {
      setUpgradeError(err instanceof Error ? err.message : 'Failed to submit upgrade request.');
    } finally {
      setSubmittingUpgrade(false);
    }
  };

  const handleDisableSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setDisableError(null);
    setSubmittingDisable(true);
    try {
      await apiRequest('/api/profile/requests/disable-account', {
        method: 'POST',
        token,
        body: {
          password: disablePassword,
          reason: disableReason.trim(),
        },
      });
      setDisablePassword('');
      setDisableReason('');
      onToast('Account disablement request submitted for administrator review.');
      await loadProfile();
    } catch (err) {
      setDisableError(err instanceof Error ? err.message : 'Failed to submit disable request.');
    } finally {
      setSubmittingDisable(false);
    }
  };

  if (loading && !profile) {
    return (
      <div className="space-y-6">
        <div className="h-36 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-64 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
          <div className="h-64 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (!profile) return null;

  const currentTierIdx = TIER_ORDER.indexOf(profile.membershipTier);
  const higherTiers = TIER_ORDER.slice(currentTierIdx + 1);
  const hasPendingUpgrade = requests.some(
    (r) => r.requestType === 'membership_upgrade' && r.status === 'pending'
  );
  const hasPendingDisable =
    profile.accountStatus === 'pending_disable' ||
    requests.some((r) => r.requestType === 'disable_main_account' && r.status === 'pending');

  return (
    <div className="space-y-6">
      {/* Customer Banking Identity Card */}
      <section className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-lg bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-100">{profile.name}</h2>
              <p className="text-sm text-slate-400 font-mono">{profile.email}</p>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-xs text-slate-400">Account Status</div>
            <div
              className={`mt-0.5 text-sm font-semibold capitalize ${
                profile.accountStatus === 'active'
                  ? 'text-emerald-400'
                  : 'text-amber-300'
              }`}
            >
              {profile.accountStatus === 'pending_disable' ? 'Pending Disablement' : profile.accountStatus}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-[#1E2732]">
          <div className="p-4 bg-[#0F141B] border border-[#222C38] rounded-lg">
            <div className="text-xs text-slate-400">14-Digit Account Number</div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-semibold text-slate-100 tabular-nums tracking-wider">
                {profile.accountNumber}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyAccountNumber()}
                aria-label="Copy account number"
                className="p-1 text-slate-400 hover:text-emerald-400 cursor-pointer"
              >
                {copiedAcc ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="p-4 bg-[#0F141B] border border-[#222C38] rounded-lg">
            <div className="text-xs text-slate-400">Membership Tier</div>
            <div className="mt-1.5 text-sm font-semibold text-emerald-400">
              {profile.membershipTier}
            </div>
            <div className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
              Sub-accounts: {profile.activeSubAccountsCount ?? 0} / {profile.subAccountLimit}
            </div>
          </div>

          <div className="p-4 bg-[#0F141B] border border-[#222C38] rounded-lg">
            <div className="text-xs text-slate-400">Declared Monthly Income</div>
            <div className="mt-1.5 font-mono text-sm font-semibold text-slate-100 tabular-nums">
              {formatPKR(profile.monthlyIncomePKR)}
            </div>
          </div>

          <div className="p-4 bg-[#0F141B] border border-[#222C38] rounded-lg">
            <div className="text-xs text-slate-400">Main Unallocated Balance</div>
            <div className="mt-1.5 font-mono text-sm font-semibold text-slate-100 tabular-nums">
              {formatPKR(profile.unallocatedBalance)}
            </div>
          </div>
        </div>
      </section>

      {/* Tier Matrix Reference */}
      <section className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
        <h3 className="text-sm font-semibold text-slate-100 mb-3">
          Membership Levels &amp; Sub-Account Quotas
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {TIER_DETAILS.map((item) => {
            const isCurrent = item.tier === profile.membershipTier;
            return (
              <div
                key={item.tier}
                className={`p-3.5 rounded-lg border ${
                  isCurrent
                    ? 'bg-emerald-500/10 border-emerald-500/40'
                    : 'bg-[#0F141B] border-[#222C38]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-100">{item.tier}</span>
                  {isCurrent && (
                    <span className="text-[11px] font-medium text-emerald-400">Current</span>
                  )}
                </div>
                <div className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
                  {item.incomeBand}
                </div>
                <div className="mt-1.5 text-xs text-slate-300">
                  Up to <span className="font-mono font-semibold">{item.subLimit}</span>{' '}
                  {item.subLimit === 1 ? 'sub-account' : 'sub-accounts'}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Change Password Form */}
        <form
          onSubmit={handlePasswordSubmit}
          className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-slate-100">Change Password</h3>
          </div>
          <p className="text-xs text-slate-400">
            Verify your current password to update your customer login credentials.
          </p>

          {passwordError && (
            <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
              {passwordError}
            </div>
          )}

          <div>
            <label htmlFor="prof-cur-pw" className="block text-xs font-medium text-slate-300 mb-1.5">
              Current Password
            </label>
            <input
              id="prof-cur-pw"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label htmlFor="prof-new-pw" className="block text-xs font-medium text-slate-300 mb-1.5">
              New Password (min 6 characters)
            </label>
            <input
              id="prof-new-pw"
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label htmlFor="prof-conf-pw" className="block text-xs font-medium text-slate-300 mb-1.5">
              Confirm New Password
            </label>
            <input
              id="prof-conf-pw"
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <button
            type="submit"
            disabled={savingPassword}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savingPassword ? 'Updating...' : 'Update Password'}
          </button>
        </form>

        {/* Apply for Higher Membership Tier */}
        <form
          onSubmit={handleUpgradeSubmit}
          className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-slate-100">
              Apply for Higher Membership Level
            </h3>
          </div>
          <p className="text-xs text-slate-400">
            Unlock more sub-accounts by submitting an income &amp; tier upgrade request for Admin approval.
          </p>

          {higherTiers.length === 0 ? (
            <div className="p-4 bg-[#0F141B] border border-[#222C38] rounded-lg text-xs text-emerald-400">
              You are already on the highest membership tier (Private — 10 sub-accounts).
            </div>
          ) : hasPendingUpgrade ? (
            <div className="p-4 bg-[#0F141B] border border-amber-500/35 rounded-lg text-xs text-amber-300">
              Your membership upgrade request is currently pending Administrator approval.
            </div>
          ) : (
            <>
              {upgradeError && (
                <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
                  {upgradeError}
                </div>
              )}

              <div>
                <label htmlFor="prof-tier" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Requested Tier
                </label>
                <select
                  id="prof-tier"
                  value={requestedTier}
                  onChange={(e) => setRequestedTier(e.target.value as MembershipTier)}
                  className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  {higherTiers.map((t) => (
                    <option key={t} value={t}>
                      {t} ({TIER_DETAILS.find((d) => d.tier === t)?.subLimit} sub-accounts)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="prof-inc" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Updated Monthly Income (Integer PKR)
                </label>
                <input
                  id="prof-inc"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={proposedIncome}
                  onChange={(e) => setProposedIncome(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label htmlFor="prof-up-reason" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Supporting Note
                </label>
                <input
                  id="prof-up-reason"
                  type="text"
                  required
                  maxLength={300}
                  value={upgradeReason}
                  onChange={(e) => setUpgradeReason(e.target.value)}
                  placeholder="e.g. Monthly salary increment or business revenue growth"
                  className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <button
                type="submit"
                disabled={submittingUpgrade}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] text-slate-100 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400" />
                {submittingUpgrade ? 'Submitting...' : 'Submit Upgrade Application'}
              </button>
            </>
          )}
        </form>
      </div>

      {/* Request Main Account Disablement */}
      <form
        onSubmit={handleDisableSubmit}
        className="bg-[#131A22] border border-red-500/25 rounded-xl p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-400" />
          <h3 className="text-base font-semibold text-slate-100">
            Request Main Account Disablement
          </h3>
        </div>
        <p className="text-xs text-slate-400">
          Submit a formal request to permanently disable your main customer account. An Administrator must review and approve this request before sign-in access is locked.
        </p>

        {hasPendingDisable ? (
          <div className="p-3.5 bg-[#0F141B] border border-amber-500/35 rounded-lg text-xs text-amber-300">
            Account disablement request is already pending Administrator approval.
          </div>
        ) : (
          <>
            {disableError && (
              <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
                {disableError}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="prof-dis-pw" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Confirm Current Password
                </label>
                <input
                  id="prof-dis-pw"
                  type="password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-red-500"
                />
              </div>
              <div>
                <label htmlFor="prof-dis-reason" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Reason for Closure
                </label>
                <input
                  id="prof-dis-reason"
                  type="text"
                  required
                  maxLength={300}
                  value={disableReason}
                  onChange={(e) => setDisableReason(e.target.value)}
                  placeholder="Reason for disabling account"
                  className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-red-500"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submittingDisable}
              className="px-4 py-2 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submittingDisable ? 'Submitting...' : 'Request Account Disablement'}
            </button>
          </>
        )}
      </form>

      {/* Submitted Requests Log */}
      <section className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#222C38]">
          <h3 className="text-base font-semibold text-slate-100">Your Service Requests</h3>
        </div>
        {requests.length === 0 ? (
          <div className="p-6 text-xs text-slate-400">
            No membership upgrade or permanent disablement requests submitted yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                  <th className="py-2.5 px-5">Request</th>
                  <th className="py-2.5 px-5">Target</th>
                  <th className="py-2.5 px-5">Reason</th>
                  <th className="py-2.5 px-5">Status</th>
                  <th className="py-2.5 px-5">Admin Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C2530] text-xs">
                {requests.map((r) => (
                  <tr key={r.id} className="hover:bg-[#18212C]/70">
                    <td className="py-2.5 px-5 font-medium text-slate-100 capitalize">
                      {r.requestType.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 px-5 text-slate-300 font-mono">{r.targetLabel || '—'}</td>
                    <td className="py-2.5 px-5 text-slate-400 max-w-xs truncate">{r.reason}</td>
                    <td
                      className={`py-2.5 px-5 font-semibold capitalize ${
                        r.status === 'approved'
                          ? 'text-emerald-400'
                          : r.status === 'rejected'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {r.status}
                    </td>
                    <td className="py-2.5 px-5 text-slate-400">{r.adminNote || 'Pending review'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
