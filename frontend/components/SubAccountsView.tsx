import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  Ban,
  Check,
  Copy,
  CreditCard,
  Layers,
  PauseCircle,
  PlayCircle,
  Plus,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import { MembershipTier, SubAccountItem } from '../types.ts';

interface SubAccountsViewProps {
  token: string;
  unallocatedBalance: number;
  onDataMutated: () => void;
  onToast: (msg: string) => void;
  onGoProfile: () => void;
  onGoCards: () => void;
}

type SubModalState =
  | { kind: 'fund'; sub: SubAccountItem }
  | { kind: 'transfer'; sub: SubAccountItem }
  | { kind: 'delegate'; sub: SubAccountItem }
  | { kind: 'disable'; sub: SubAccountItem }
  | null;

export function SubAccountsView({
  token,
  unallocatedBalance,
  onDataMutated,
  onToast,
  onGoProfile,
  onGoCards,
}: SubAccountsViewProps) {
  const [subAccounts, setSubAccounts] = useState<SubAccountItem[]>([]);
  const [membershipTier, setMembershipTier] = useState<MembershipTier>('Basic');
  const [subAccountLimit, setSubAccountLimit] = useState(1);
  const [activeCount, setActiveCount] = useState(0);
  const [mainAccountNumber, setMainAccountNumber] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [newSubName, setNewSubName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [modal, setModal] = useState<SubModalState>(null);
  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [transferTarget, setTransferTarget] = useState('main');
  const [delegateName, setDelegateName] = useState('');
  const [delegateEmail, setDelegateEmail] = useState('');
  const [delegatePassword, setDelegatePassword] = useState('');
  const [disableReason, setDisableReason] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submittingModal, setSubmittingModal] = useState(false);

  const loadSubAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        membershipTier: MembershipTier;
        subAccountLimit: number;
        activeCount: number;
        mainAccountNumber: string | null;
        subAccounts: SubAccountItem[];
      }>('/api/sub-accounts', { token });
      setMembershipTier(res.membershipTier);
      setSubAccountLimit(res.subAccountLimit);
      setActiveCount(res.activeCount);
      setMainAccountNumber(res.mainAccountNumber);
      setSubAccounts(res.subAccounts);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load sub-accounts.');
    } finally {
      setLoading(false);
    }
  }, [token, onToast]);

  useEffect(() => {
    void loadSubAccounts();
  }, [loadSubAccounts]);

  const handleCreateSubAccount = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!newSubName.trim()) {
      setCreateError('Enter a sub-account name.');
      return;
    }
    setCreating(true);
    try {
      const res = await apiRequest<{ subAccount: SubAccountItem }>('/api/sub-accounts', {
        method: 'POST',
        token,
        body: { name: newSubName.trim() },
      });
      setNewSubName('');
      onToast(`Opened sub-account "${res.subAccount.name}" (${res.subAccount.subAccountNumber}).`);
      await loadSubAccounts();
      onDataMutated();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create sub-account.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyNumber = async (id: string, num: string) => {
    try {
      await navigator.clipboard.writeText(num);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      setCopiedId(null);
    }
  };

  const handleToggleFreeze = async (sub: SubAccountItem) => {
    try {
      const res = await apiRequest<{ status: string }>(`/api/sub-accounts/${sub.id}/toggle-freeze`, {
        method: 'PATCH',
        token,
      });
      onToast(
        res.status === 'temporarily_disabled'
          ? `Temporarily disabled "${sub.name}".`
          : `Re-activated "${sub.name}".`
      );
      await loadSubAccounts();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update sub-account status.');
    }
  };

  const handleToggleDelegateActive = async (sub: SubAccountItem) => {
    try {
      const res = await apiRequest<{ active: boolean }>(
        `/api/sub-accounts/${sub.id}/delegate/toggle`,
        { method: 'PATCH', token }
      );
      onToast(res.active ? 'Delegate access enabled.' : 'Delegate access paused.');
      await loadSubAccounts();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update delegate access.');
    }
  };

  const handleRevokeDelegate = async (sub: SubAccountItem) => {
    try {
      await apiRequest(`/api/sub-accounts/${sub.id}/delegate`, {
        method: 'DELETE',
        token,
      });
      onToast(`Revoked delegate login from "${sub.name}".`);
      await loadSubAccounts();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to revoke delegate.');
    }
  };

  const openModal = (next: SubModalState) => {
    setModal(next);
    setAmountInput('');
    setNoteInput('');
    setTransferTarget('main');
    setDelegateName('');
    setDelegateEmail('');
    setDelegatePassword('');
    setDisableReason('');
    setModalError(null);
  };

  const handleModalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    setModalError(null);
    setSubmittingModal(true);

    try {
      if (modal.kind === 'fund') {
        if (!/^\d+$/.test(amountInput.trim()) || Number(amountInput.trim()) <= 0) {
          throw new Error('Enter a valid positive PKR amount.');
        }
        await apiRequest(`/api/sub-accounts/${modal.sub.id}/fund`, {
          method: 'POST',
          token,
          body: {
            amount: Number(amountInput.trim()),
            description: noteInput.trim() || `Funded ${modal.sub.name}`,
          },
        });
        onToast(`Funded "${modal.sub.name}" with PKR ${Number(amountInput).toLocaleString('en-US')}.`);
      } else if (modal.kind === 'transfer') {
        if (!/^\d+$/.test(amountInput.trim()) || Number(amountInput.trim()) <= 0) {
          throw new Error('Enter a valid positive PKR amount.');
        }
        await apiRequest(`/api/sub-accounts/${modal.sub.id}/transfer`, {
          method: 'POST',
          token,
          body: {
            toTargetId: transferTarget,
            amount: Number(amountInput.trim()),
            description: noteInput.trim() || undefined,
          },
        });
        onToast(`Transferred PKR ${Number(amountInput).toLocaleString('en-US')} from "${modal.sub.name}".`);
      } else if (modal.kind === 'delegate') {
        await apiRequest(`/api/sub-accounts/${modal.sub.id}/delegate`, {
          method: 'POST',
          token,
          body: {
            name: delegateName.trim(),
            email: delegateEmail.trim(),
            password: delegatePassword,
          },
        });
        onToast(`Assigned scoped delegate login (${delegateEmail.trim()}) to "${modal.sub.name}".`);
      } else if (modal.kind === 'disable') {
        await apiRequest(`/api/sub-accounts/${modal.sub.id}/request-permanent-disable`, {
          method: 'POST',
          token,
          body: {
            reason: disableReason.trim() || 'Customer requested permanent sub-account closure',
          },
        });
        onToast(`Submitted permanent disablement request for "${modal.sub.name}".`);
      }

      setModal(null);
      await loadSubAccounts();
      onDataMutated();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setSubmittingModal(false);
    }
  };

  const atLimit = activeCount >= subAccountLimit;
  const activePeers = subAccounts.filter((s) => s.status === 'active');

  return (
    <div className="space-y-6">
      {/* Header & Tier Quota Banner */}
      <section className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-emerald-400" />
              <h2 className="text-lg font-semibold text-slate-100">Virtual Sub-Accounts</h2>
            </div>
            <p className="text-sm text-slate-400">
              Each sub-account gets a unique 16-digit number (sharing your main account&apos;s first 12 digits), dedicated cards, income/spending tracking, and optional scoped delegate access.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <div className="px-3.5 py-2 bg-[#0F141B] border border-[#222C38] rounded-lg">
              <div className="text-[11px] text-slate-400">Tier Quota ({membershipTier})</div>
              <div className="font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                {activeCount} / {subAccountLimit} used
              </div>
            </div>
            {mainAccountNumber && (
              <div className="px-3.5 py-2 bg-[#0F141B] border border-[#222C38] rounded-lg">
                <div className="text-[11px] text-slate-400">Main 14-Digit Prefix</div>
                <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {mainAccountNumber.slice(0, 12)}
                  <span className="text-slate-500">{mainAccountNumber.slice(12)}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Create Sub-Account Form */}
        <form onSubmit={handleCreateSubAccount} className="pt-4 border-t border-[#1E2732] space-y-3">
          {createError && (
            <div role="alert" className="px-3.5 py-2 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
              {createError}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              type="text"
              maxLength={60}
              disabled={atLimit || creating}
              value={newSubName}
              onChange={(e) => setNewSubName(e.target.value)}
              placeholder={
                atLimit
                  ? `Limit reached (${subAccountLimit} max for ${membershipTier})`
                  : 'New sub-account label (e.g. Child Allowance, Household Staff)'
              }
              className="flex-1 px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-60"
            />
            {atLimit ? (
              <button
                type="button"
                onClick={onGoProfile}
                className="px-4 py-2 bg-[#18212C] hover:bg-[#1E2936] border border-emerald-500/40 text-emerald-300 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Upgrade Tier in Profile &rarr;
              </button>
            ) : (
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {creating ? 'Opening...' : 'Open Sub-Account'}
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Sub-Accounts Grid */}
      {loading && subAccounts.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="h-56 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
          ))}
        </div>
      ) : subAccounts.length === 0 ? (
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-10 text-center space-y-2">
          <h3 className="text-base font-semibold text-slate-100">No sub-accounts yet</h3>
          <p className="text-sm text-slate-400 max-w-md mx-auto">
            Open your first 16-digit sub-account above to issue dedicated cards or share a scoped balance with a family member.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {subAccounts.map((sub) => {
            const isClosed = sub.status === 'permanently_disabled';
            const isPendingDisable = sub.status === 'pending_permanent_disable';
            const isFrozen = sub.status === 'temporarily_disabled';
            const isActive = sub.status === 'active';

            return (
              <div
                key={sub.id}
                className={`bg-[#131A22] border rounded-xl p-5 flex flex-col justify-between space-y-4 ${
                  isClosed ? 'border-[#1C2530] opacity-70' : 'border-[#222C38]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-100">{sub.name}</h3>
                        <span
                          className={`text-[11px] font-medium ${
                            isActive
                              ? 'text-emerald-400'
                              : isFrozen
                                ? 'text-amber-300'
                                : 'text-red-400'
                          }`}
                        >
                          {sub.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 font-mono text-xs text-slate-300 tabular-nums">
                        <span>
                          {sub.subAccountNumber.slice(0, 12)}
                          <span className="text-emerald-400 font-semibold">
                            {sub.subAccountNumber.slice(12)}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyNumber(sub.id, sub.subAccountNumber)}
                          aria-label="Copy 16-digit sub-account number"
                          className="p-1 text-slate-400 hover:text-emerald-400 cursor-pointer"
                        >
                          {copiedId === sub.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-[11px] text-slate-400">Balance</div>
                      <div className="font-mono text-xl font-semibold text-slate-100 tabular-nums">
                        {formatPKR(sub.balance)}
                      </div>
                    </div>
                  </div>

                  {/* Per-Sub-Account Income & Spending Totals */}
                  <div className="grid grid-cols-2 gap-3 p-3 bg-[#0F141B] border border-[#222C38] rounded-lg">
                    <div>
                      <div className="text-[11px] text-slate-400">Total Income / Credits</div>
                      <div className="font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                        +{formatPKR(sub.totalIncome)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Total Spendings</div>
                      <div className="font-mono text-sm font-semibold text-red-400 tabular-nums">
                        -{formatPKR(sub.totalSpending)}
                      </div>
                    </div>
                  </div>

                  {/* Scoped Delegate Access Section */}
                  <div className="p-3 bg-[#0F141B] border border-[#222C38] rounded-lg space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-300">
                        Scoped Delegate Login
                      </span>
                      {sub.delegate ? (
                        <span
                          className={`text-[11px] font-medium ${
                            sub.delegate.active ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {sub.delegate.active ? 'Active' : 'Paused'}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500">Not assigned</span>
                      )}
                    </div>

                    {sub.delegate ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="text-slate-100 font-medium truncate">{sub.delegate.name}</div>
                          <div className="text-slate-400 font-mono truncate">{sub.delegate.email}</div>
                        </div>
                        {!isClosed && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleToggleDelegateActive(sub)}
                              className="px-2.5 py-1 bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] text-slate-200 rounded-md whitespace-nowrap cursor-pointer"
                            >
                              {sub.delegate.active ? 'Pause' : 'Resume'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRevokeDelegate(sub)}
                              aria-label="Revoke delegate"
                              className="p-1.5 text-slate-400 hover:text-red-400 bg-[#18212C] border border-[#263240] rounded-md cursor-pointer"
                            >
                              <UserX className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      !isClosed && (
                        <button
                          type="button"
                          onClick={() => openModal({ kind: 'delegate', sub })}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Create Delegate Login (e.g., Child)
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Action Footer */}
                {!isClosed && (
                  <div className="pt-3 border-t border-[#1E2732] flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!isActive || unallocatedBalance <= 0}
                      onClick={() => openModal({ kind: 'fund', sub })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ArrowDownLeft className="w-3.5 h-3.5" />
                      Fund
                    </button>
                    <button
                      type="button"
                      disabled={!isActive || sub.balance <= 0}
                      onClick={() => openModal({ kind: 'transfer', sub })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] disabled:opacity-40 border border-[#263240] text-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      Transfer
                    </button>
                    <button
                      type="button"
                      disabled={!isActive}
                      onClick={onGoCards}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] disabled:opacity-40 border border-[#263240] text-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                      Cards
                    </button>
                    {!isPendingDisable && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleToggleFreeze(sub)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] text-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {isFrozen ? (
                            <>
                              <PlayCircle className="w-3.5 h-3.5 text-emerald-400" />
                              Enable
                            </>
                          ) : (
                            <>
                              <PauseCircle className="w-3.5 h-3.5 text-amber-300" />
                              Temp Disable
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openModal({ kind: 'disable', sub })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#18212C] hover:bg-red-950/60 border border-[#263240] hover:border-red-500/40 text-red-300 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Close Request
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Sub-Account Action Modal */}
      {modal && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModal(null);
          }}
        >
          <div className="w-full max-w-md bg-[#131A22] border border-[#263240] rounded-xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#222C38]">
              <h3 className="text-base font-semibold text-slate-100">
                {modal.kind === 'fund'
                  ? `Fund ${modal.sub.name}`
                  : modal.kind === 'transfer'
                    ? `Transfer from ${modal.sub.name}`
                    : modal.kind === 'delegate'
                      ? `Assign Delegate to ${modal.sub.name}`
                      : `Request Permanent Closure`}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
                {modalError}
              </div>
            )}

            <form onSubmit={handleModalSubmit} className="space-y-4">
              {modal.kind === 'fund' && (
                <>
                  <div className="text-xs text-slate-400 font-mono">
                    Main Unallocated Available: {formatPKR(unallocatedBalance)}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Amount (Integer PKR)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      autoFocus
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Note (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Monthly allowance"
                      className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </>
              )}

              {modal.kind === 'transfer' && (
                <>
                  <div className="text-xs text-slate-400 font-mono">
                    Available in {modal.sub.name}: {formatPKR(modal.sub.balance)}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Destination
                    </label>
                    <select
                      value={transferTarget}
                      onChange={(e) => setTransferTarget(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    >
                      <option value="main">Main Unallocated Account</option>
                      {activePeers
                        .filter((p) => p.id !== modal.sub.id)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.subAccountNumber})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Amount (Integer PKR)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      autoFocus
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Note (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                </>
              )}

              {modal.kind === 'delegate' && (
                <>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Create a dedicated sign-in for a trusted person (such as your child). They will only see and spend from <span className="text-slate-100 font-medium">{modal.sub.name}</span> — never your main account or other sub-accounts.
                  </p>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Delegate Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={delegateName}
                      onChange={(e) => setDelegateName(e.target.value)}
                      placeholder="e.g. Zain Khan"
                      className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Delegate Sign-In Email
                    </label>
                    <input
                      type="email"
                      required
                      value={delegateEmail}
                      onChange={(e) => setDelegateEmail(e.target.value)}
                      placeholder="child@example.com"
                      className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Delegate Password (min 6 chars)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={delegatePassword}
                      onChange={(e) => setDelegatePassword(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                </>
              )}

              {modal.kind === 'disable' && (
                <>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Request permanent closure of <span className="font-semibold text-slate-100">{modal.sub.name}</span>. Once an Administrator approves, any remaining balance ({formatPKR(modal.sub.balance)}) will be returned to your Main Account and linked cards will be cancelled.
                  </p>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Reason
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={300}
                      value={disableReason}
                      onChange={(e) => setDisableReason(e.target.value)}
                      placeholder="No longer needed"
                      className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                </>
              )}

              <div className="pt-3 border-t border-[#222C38] flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-300 bg-[#18212C] border border-[#263240] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingModal}
                  className={`px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
                    modal.kind === 'disable'
                      ? 'bg-red-600 hover:bg-red-500 text-white'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  }`}
                >
                  {submittingModal ? 'Saving...' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
