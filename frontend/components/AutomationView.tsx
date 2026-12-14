import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  PauseCircle,
  Play,
  PlayCircle,
  Route,
  Trash2,
} from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import {
  AccountLookupResult,
  AutomationRuleItem,
  SubAccountItem,
  VirtualAccount,
} from '../types.ts';

interface AutomationViewProps {
  token: string;
  envelopes: VirtualAccount[];
  onDataMutated: () => void;
  onToast: (msg: string) => void;
  onProcessingChange?: (active: boolean, label?: string) => void;
}

export function AutomationView({
  token,
  envelopes,
  onDataMutated,
  onToast,
  onProcessingChange,
}: AutomationViewProps) {
  const [rules, setRules] = useState<AutomationRuleItem[]>([]);
  const [subAccounts, setSubAccounts] = useState<SubAccountItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Income route form
  const [incLabel, setIncLabel] = useState('');
  const [senderAccNum, setSenderAccNum] = useState('');
  const [incTargetKind, setIncTargetKind] = useState<'sub_account' | 'envelope'>('envelope');
  const [incTargetId, setIncTargetId] = useState('');
  const [creatingInc, setCreatingInc] = useState(false);

  // Scheduled allocation or external account transfer form
  const [schLabel, setSchLabel] = useState('');
  const [schDay, setSchDay] = useState('1');
  const [schAmount, setSchAmount] = useState('');
  const [schTargetKind, setSchTargetKind] = useState<
    'sub_account' | 'envelope' | 'external_account'
  >('envelope');
  const [schTargetId, setSchTargetId] = useState('');
  const [schRecipientAccount, setSchRecipientAccount] = useState('');
  const [schLookup, setSchLookup] = useState<AccountLookupResult | null>(null);
  const [schLookupErr, setSchLookupErr] = useState<string | null>(null);
  const [creatingSch, setCreatingSch] = useState(false);

  const [formError, setFormError] = useState<string | null>(null);

  const loadAutomation = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, subsRes] = await Promise.all([
        apiRequest<{ rules: AutomationRuleItem[] }>('/api/automation', { token }),
        apiRequest<{ subAccounts: SubAccountItem[] }>('/api/sub-accounts', { token }),
      ]);
      setRules(rulesRes.rules);
      const activeSubs = subsRes.subAccounts.filter((s) => s.status === 'active');
      setSubAccounts(activeSubs);

      if (!incTargetId) {
        if (envelopes[0]) {
          setIncTargetKind('envelope');
          setIncTargetId(envelopes[0].id);
        } else if (activeSubs[0]) {
          setIncTargetKind('sub_account');
          setIncTargetId(activeSubs[0].id);
        }
      }
      if (!schTargetId && schTargetKind !== 'external_account') {
        if (envelopes[0]) {
          setSchTargetKind('envelope');
          setSchTargetId(envelopes[0].id);
        } else if (activeSubs[0]) {
          setSchTargetKind('sub_account');
          setSchTargetId(activeSubs[0].id);
        }
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load automation rules.');
    } finally {
      setLoading(false);
    }
  }, [token, envelopes, incTargetId, schTargetId, schTargetKind, onToast]);

  useEffect(() => {
    void loadAutomation();
  }, [loadAutomation]);

  useEffect(() => {
    if (schTargetKind !== 'external_account') {
      setSchLookup(null);
      setSchLookupErr(null);
      return;
    }
    const cleaned = schRecipientAccount.replace(/\s+/g, '').trim();
    if (!/^\d{14}$|^\d{16}$/.test(cleaned)) {
      setSchLookup(null);
      setSchLookupErr(null);
      return;
    }
    let cancelled = false;
    apiRequest<AccountLookupResult>(`/api/accounts/lookup?number=${encodeURIComponent(cleaned)}`, {
      token,
    })
      .then((res) => {
        if (!cancelled) {
          setSchLookup(res);
          setSchLookupErr(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSchLookup(null);
          setSchLookupErr(err instanceof Error ? err.message : 'Account not found.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [schTargetKind, schRecipientAccount, token]);

  const handleCreateIncomeRoute = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCreatingInc(true);
    try {
      await apiRequest('/api/automation/income-route', {
        method: 'POST',
        token,
        body: {
          label: incLabel.trim(),
          senderAccountNumber: senderAccNum.trim(),
          targetKind: incTargetKind,
          targetId: incTargetId,
        },
      });
      setIncLabel('');
      setSenderAccNum('');
      onToast('Income auto-routing rule saved.');
      await loadAutomation();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save income rule.');
    } finally {
      setCreatingInc(false);
    }
  };

  const handleCreateScheduled = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!/^\d+$/.test(schAmount.trim()) || Number(schAmount.trim()) <= 0) {
      setFormError('Enter a positive integer PKR amount.');
      return;
    }
    setCreatingSch(true);
    try {
      await apiRequest('/api/automation/scheduled', {
        method: 'POST',
        token,
        body: {
          label: schLabel.trim(),
          scheduleDay: Number(schDay),
          amount: Number(schAmount.trim()),
          targetKind: schTargetKind,
          targetId: schTargetKind === 'external_account' ? undefined : schTargetId,
          recipientAccountNumber:
            schTargetKind === 'external_account'
              ? schRecipientAccount.replace(/\s+/g, '').trim()
              : undefined,
        },
      });
      setSchLabel('');
      setSchAmount('');
      setSchRecipientAccount('');
      setSchLookup(null);
      onToast('Scheduled rule created.');
      await loadAutomation();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save scheduled rule.');
    } finally {
      setCreatingSch(false);
    }
  };

  const handleToggleRule = async (id: string) => {
    try {
      await apiRequest(`/api/automation/${id}/toggle`, { method: 'PATCH', token });
      await loadAutomation();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to toggle rule.');
    }
  };

  const handleRunNow = async (rule: AutomationRuleItem) => {
    onProcessingChange?.(true, `Running "${rule.label}"...`);
    try {
      await apiRequest(`/api/automation/${rule.id}/run-now`, { method: 'POST', token });
      onToast(`Executed "${rule.label}" (${formatPKR(rule.amount || 0)} → ${rule.targetName}).`);
      await loadAutomation();
      onDataMutated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to run rule.');
    } finally {
      onProcessingChange?.(false);
    }
  };

  const handleDeleteRule = async (id: string) => {
    try {
      await apiRequest(`/api/automation/${id}`, { method: 'DELETE', token });
      onToast('Automation rule deleted.');
      await loadAutomation();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete rule.');
    }
  };

  const incomeRules = rules.filter((r) => r.kind === 'income_route');
  const scheduledRules = rules.filter((r) => r.kind === 'scheduled_transfer');

  return (
    <div className="space-y-6">
      {formError && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
          {formError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* 1. Automated Income Routing */}
        <form
          onSubmit={handleCreateIncomeRoute}
          className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Route className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-100">Income Auto-Routing</h2>
              <p className="text-xs text-slate-400">
                Link a sender account number to route matching incoming deposits straight to a Sub-account or Envelope.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Rule Label</label>
            <input
              type="text"
              required
              maxLength={100}
              value={incLabel}
              onChange={(e) => setIncLabel(e.target.value)}
              placeholder="e.g. Employer Payroll to Savings"
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Sender Account Number
            </label>
            <input
              type="text"
              required
              maxLength={32}
              value={senderAccNum}
              onChange={(e) => setSenderAccNum(e.target.value)}
              placeholder="e.g. 14-digit PocketWise # or IBAN"
              className="w-full px-3.5 py-2 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Target Type</label>
              <select
                value={incTargetKind}
                onChange={(e) => {
                  const kind = e.target.value as 'sub_account' | 'envelope';
                  setIncTargetKind(kind);
                  setIncTargetId(
                    kind === 'sub_account' ? subAccounts[0]?.id || '' : envelopes[0]?.id || ''
                  );
                }}
                className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              >
                <option value="envelope">Envelope</option>
                <option value="sub_account">Sub-account</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Destination</label>
              <select
                value={incTargetId}
                onChange={(e) => setIncTargetId(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              >
                {(incTargetKind === 'sub_account' ? subAccounts : envelopes).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={creatingInc || !incTargetId}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
          >
            {creatingInc ? 'Saving...' : 'Add Income Routing Rule'}
          </button>
        </form>

        {/* 2. Scheduled Transfers (Envelopes, Sub-accounts, OR Other Customer Accounts) */}
        <form
          onSubmit={handleCreateScheduled}
          className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Scheduled Spending &amp; Account Transfers
              </h2>
              <p className="text-xs text-slate-400">
                Choose a day of the month (1–28) to automatically move PKR to an Envelope, Sub-account, or another customer&apos;s 14/16-digit account.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Rule Label</label>
            <input
              type="text"
              required
              maxLength={100}
              value={schLabel}
              onChange={(e) => setSchLabel(e.target.value)}
              placeholder="e.g. Monthly Rent or Parent Support"
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Day of Month (1–28)
              </label>
              <input
                type="number"
                min={1}
                max={28}
                required
                value={schDay}
                onChange={(e) => setSchDay(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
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
                value={schAmount}
                onChange={(e) => setSchAmount(e.target.value)}
                placeholder="5000"
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Destination Type</label>
              <select
                value={schTargetKind}
                onChange={(e) => {
                  const kind = e.target.value as 'sub_account' | 'envelope' | 'external_account';
                  setSchTargetKind(kind);
                  if (kind === 'sub_account') setSchTargetId(subAccounts[0]?.id || '');
                  else if (kind === 'envelope') setSchTargetId(envelopes[0]?.id || '');
                  else setSchTargetId('');
                }}
                className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              >
                <option value="envelope">Virtual Envelope</option>
                <option value="sub_account">My Sub-account</option>
                <option value="external_account">Other Account (14/16-digit)</option>
              </select>
            </div>

            {schTargetKind !== 'external_account' ? (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Destination</label>
                <select
                  value={schTargetId}
                  onChange={(e) => setSchTargetId(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                >
                  {(schTargetKind === 'sub_account' ? subAccounts : envelopes).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Recipient Account #
                </label>
                <input
                  type="text"
                  required
                  maxLength={20}
                  value={schRecipientAccount}
                  onChange={(e) => setSchRecipientAccount(e.target.value)}
                  placeholder="14 or 16 digits"
                  className="w-full px-3 py-2 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                />
              </div>
            )}
          </div>

          {schTargetKind === 'external_account' && schLookup && (
            <div className="px-3 py-2 rounded-lg bg-emerald-950/35 border border-emerald-500/35 flex items-center gap-2 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Verified: {schLookup.recipientName}
                {schLookup.subAccountName ? ` · ${schLookup.subAccountName}` : ''}
              </span>
            </div>
          )}
          {schTargetKind === 'external_account' && schLookupErr && (
            <div className="text-xs text-red-400">{schLookupErr}</div>
          )}

          <button
            type="submit"
            disabled={
              creatingSch ||
              (schTargetKind === 'external_account' ? !schLookup : !schTargetId)
            }
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
          >
            {creatingSch ? 'Saving...' : 'Save Scheduled Rule'}
          </button>
        </form>
      </div>

      {/* Active Rules Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#222C38] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">
              Income Auto-Routing Rules ({incomeRules.length})
            </h3>
          </div>
          {loading && incomeRules.length === 0 ? (
            <div className="p-5 text-xs text-slate-400">Loading rules...</div>
          ) : incomeRules.length === 0 ? (
            <div className="p-5 text-xs text-slate-400">
              No sender account links configured yet.
            </div>
          ) : (
            <div className="divide-y divide-[#1C2530]">
              {incomeRules.map((rule) => (
                <div key={rule.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">{rule.label}</div>
                    <div className="text-xs text-slate-400 font-mono truncate">
                      Sender {rule.senderAccountNumber} &rarr;{' '}
                      {rule.targetKind === 'sub_account' ? 'Sub' : 'Env'}: {rule.targetName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleRule(rule.id)}
                      className="p-1.5 bg-[#18212C] border border-[#263240] rounded-md text-slate-300 hover:text-emerald-400 cursor-pointer"
                      title={rule.active ? 'Pause rule' : 'Resume rule'}
                    >
                      {rule.active ? (
                        <PauseCircle className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <PlayCircle className="w-4 h-4 text-amber-300" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule.id)}
                      className="p-1.5 bg-[#18212C] border border-[#263240] rounded-md text-slate-400 hover:text-red-400 cursor-pointer"
                      aria-label="Delete rule"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#222C38] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">
              Scheduled Monthly Rules ({scheduledRules.length})
            </h3>
          </div>
          {loading && scheduledRules.length === 0 ? (
            <div className="p-5 text-xs text-slate-400">Loading rules...</div>
          ) : scheduledRules.length === 0 ? (
            <div className="p-5 text-xs text-slate-400">
              No scheduled date rules configured yet.
            </div>
          ) : (
            <div className="divide-y divide-[#1C2530]">
              {scheduledRules.map((rule) => (
                <div key={rule.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">{rule.label}</div>
                    <div className="text-xs text-slate-400 font-mono truncate tabular-nums">
                      Day {rule.scheduleDay} · {formatPKR(rule.amount || 0)} &rarr;{' '}
                      {rule.targetKind === 'external_account' ? 'Ext: ' : ''}
                      {rule.targetName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleRunNow(rule)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] text-emerald-400 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      Run Now
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleRule(rule.id)}
                      className="p-1.5 bg-[#18212C] border border-[#263240] rounded-md text-slate-300 cursor-pointer"
                      title={rule.active ? 'Pause' : 'Resume'}
                    >
                      {rule.active ? (
                        <PauseCircle className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <PlayCircle className="w-4 h-4 text-amber-300" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule.id)}
                      className="p-1.5 bg-[#18212C] border border-[#263240] rounded-md text-slate-400 hover:text-red-400 cursor-pointer"
                      aria-label="Delete rule"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
