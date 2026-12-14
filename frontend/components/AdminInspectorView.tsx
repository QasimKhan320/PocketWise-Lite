import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Copy,
  Database,
  Layers,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { ApiError, apiRequest, formatPKR } from '../api.ts';
import {
  AdminOverviewResponse,
  ExplainSummary,
  ServiceRequestItem,
  SetupStatus,
  UserProfile,
} from '../types.ts';

interface AdminInspectorViewProps {
  token: string;
  user: UserProfile;
  diagnosticsOnly?: boolean;
  onUserUpdated: (token: string, user: UserProfile) => void;
  onDataMutated: () => void;
}

type InspectorTab =
  | 'requests'
  | 'rbac'
  | 'schemas'
  | 'indexes'
  | 'aggregation'
  | 'transactions'
  | 'bulk';

interface SchemaInfo {
  collection: string;
  validationLevel: string;
  validationAction: string;
  validator: unknown;
}

interface IndexCollectionInfo {
  name: string;
  indexes: Array<{
    name: string;
    key: Record<string, number>;
    unique?: boolean;
  }>;
}

interface ExplainResponse {
  queryDescription: string;
  indexAdded: string;
  totalDocumentsForUser: number;
  beforeIndexPlan: ExplainSummary;
  afterIndexPlan: ExplainSummary;
}

interface AggregationResponse {
  durationMs: number;
  pipelineDisplay: unknown[];
  results: Array<{
    category: string;
    totalSpentPKR: number;
    transactionCount: number;
    averageSpendPKR: number;
    currentAccountBalancePKR: number | null;
    accountActive: boolean;
  }>;
}

const READONLY_MONGOSH_SNIPPET = `// Optional privileged setup: in MongoDB Atlas UI use Security -> Database Access
// (built-in "read" role on pocketwise_lite), or run via mongosh with passwordPrompt():
use("pocketwise_lite");
db.createUser({
  user: "pocketwise_readonly",
  pwd: passwordPrompt(),
  roles: [{ role: "read", db: "pocketwise_lite" }]
});`;

function CopySnippetButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function AdminInspectorView({
  token,
  user,
  diagnosticsOnly = false,
  onUserUpdated,
  onDataMutated,
}: AdminInspectorViewProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>(diagnosticsOnly ? 'schemas' : 'requests');
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [passcode, setPasscode] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [rbacProbeResult, setRbacProbeResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Admin service requests & overview/RBAC state
  const [requests, setRequests] = useState<ServiceRequestItem[]>([]);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [roleUpdatingId, setRoleUpdatingId] = useState<string | null>(null);

  // Schemas & Validation test
  const [schemas, setSchemas] = useState<SchemaInfo[]>([]);
  const [schemaTestResult, setSchemaTestResult] = useState<unknown>(null);
  const [testingSchema, setTestingSchema] = useState(false);

  // Indexes & Explain
  const [indexesData, setIndexesData] = useState<IndexCollectionInfo[]>([]);
  const [explainData, setExplainData] = useState<ExplainResponse | null>(null);
  const [runningExplain, setRunningExplain] = useState(false);

  // Aggregation Inspector
  const [aggData, setAggData] = useState<AggregationResponse | null>(null);
  const [runningAgg, setRunningAgg] = useState(false);

  // Sessions & Concurrency tests
  const [rollbackResult, setRollbackResult] = useState<{
    supportsTransactions: boolean;
    rolledBack: boolean;
    balanceBefore: number;
    balanceAfter: number;
    tentativeCreditAttempted: number;
    rollbackReason: string;
  } | null>(null);
  const [runningRollback, setRunningRollback] = useState(false);

  const [concurrencyResult, setConcurrencyResult] = useState<{
    initialProbeBalance: number;
    attemptedSpendPerWorker: number;
    finalProbeBalance: number;
    succeededCount: number;
    preventedDoubleSpend: boolean;
    results: Array<{ worker: string; status: string; reason: string }>;
  } | null>(null);
  const [runningConcurrency, setRunningConcurrency] = useState(false);

  // Bulk 10k Seed
  const [bulkResult, setBulkResult] = useState<{
    insertedCount: number;
    netBalanceAddedPKR: number;
    insertDurationMs: number;
    paginatedQueryMs: number;
    paginatedSampleSize: number;
    totalUserTransactions: number;
  } | null>(null);
  const [runningBulk, setRunningBulk] = useState(false);

  useEffect(() => {
    apiRequest<SetupStatus>('/api/auth/setup-status')
      .then(setSetupStatus)
      .catch(() => {});
  }, []);

  const loadServiceRequests = useCallback(async () => {
    if (user.role !== 'admin') return;
    setLoadingRequests(true);
    setError(null);
    try {
      const res = await apiRequest<{ pendingCount: number; requests: ServiceRequestItem[] }>(
        '/api/admin/requests',
        { token }
      );
      setRequests(res.requests);
      setPendingRequestsCount(res.pendingCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load service requests.');
    } finally {
      setLoadingRequests(false);
    }
  }, [token, user.role]);

  const loadAdminOverview = useCallback(async () => {
    if (user.role !== 'admin') return;
    setLoadingOverview(true);
    setError(null);
    try {
      const res = await apiRequest<AdminOverviewResponse>('/api/admin/overview', { token });
      setOverview(res);
      setPendingRequestsCount(res.stats.pendingRequestsCount ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setLoadingOverview(false);
    }
  }, [token, user.role]);

  const loadSchemas = useCallback(async () => {
    if (user.role !== 'admin') return;
    try {
      const res = await apiRequest<{ schemas: SchemaInfo[] }>('/api/admin/inspector/schemas', { token });
      setSchemas(res.schemas);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load schemas.');
    }
  }, [token, user.role]);

  const loadIndexes = useCallback(async () => {
    if (user.role !== 'admin') return;
    try {
      const res = await apiRequest<{ collections: IndexCollectionInfo[] }>(
        '/api/admin/inspector/indexes',
        { token }
      );
      setIndexesData(res.collections);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load indexes.');
    }
  }, [token, user.role]);

  const loadAggregation = useCallback(async () => {
    if (user.role !== 'admin') return;
    setRunningAgg(true);
    try {
      const res = await apiRequest<AggregationResponse>('/api/admin/inspector/aggregation', {
        token,
      });
      setAggData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run aggregation.');
    } finally {
      setRunningAgg(false);
    }
  }, [token, user.role]);

  useEffect(() => {
    if (user.role !== 'admin') return;
    if (activeTab === 'requests') void loadServiceRequests();
    if (activeTab === 'rbac') void loadAdminOverview();
    if (activeTab === 'schemas') void loadSchemas();
    if (activeTab === 'indexes') void loadIndexes();
    if (activeTab === 'aggregation') void loadAggregation();
  }, [activeTab, user.role, loadServiceRequests, loadAdminOverview, loadSchemas, loadIndexes, loadAggregation]);

  const handleClaimAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setClaiming(true);
    setError(null);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/claim-admin', {
        method: 'POST',
        token,
        body: passcode ? { passcode } : {},
      });
      onUserUpdated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to claim admin role.');
    } finally {
      setClaiming(false);
    }
  };

  const handleVerifyRbacBlock = async () => {
    setRbacProbeResult(null);
    try {
      await apiRequest('/api/admin/overview', { token });
      setRbacProbeResult('200 OK — Admin access granted.');
    } catch (err) {
      if (err instanceof ApiError) {
        setRbacProbeResult(`HTTP ${err.status} — ${err.message}`);
      } else {
        setRbacProbeResult('Request rejected by server RBAC.');
      }
    }
  };

  // Non-admin RBAC Gate
  if (user.role !== 'admin') {
    return (
      <div className="max-w-2xl space-y-6">
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-[#0F141B] border border-[#222C38] flex items-center justify-center text-emerald-400 shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-100">
                Administrator Role Required
              </h2>
              <p className="mt-1 text-sm text-slate-400 leading-relaxed">
                Your account (<span className="font-mono text-xs text-slate-200">{user.email}</span>) has role{' '}
                <span className="font-mono font-semibold text-slate-100">{user.role}</span>. Server-side RBAC blocks access to user role management, schema probes, explain diagnostics, and 10,000-row bulk seeding.
              </p>
            </div>
          </div>

          <div className="mt-5 pt-5 border-t border-[#222C38] flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleVerifyRbacBlock}
              className="px-4 py-2 text-sm font-medium text-slate-200 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Test Server RBAC Enforcement
            </button>
            {rbacProbeResult && (
              <span className="font-mono text-xs text-red-300 bg-red-950/50 border border-red-500/35 px-3 py-1.5 rounded-lg">
                {rbacProbeResult}
              </span>
            )}
          </div>
        </div>

        {setupStatus && (!setupStatus.hasAdmin || setupStatus.passcodeConfigured) && (
          <form
            onSubmit={handleClaimAdmin}
            className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <h3 className="text-base font-semibold text-slate-100">
                {setupStatus.passcodeConfigured
                  ? 'Elevate with Admin Passcode'
                  : 'Claim Initial Administrator Role'}
              </h3>
            </div>
            <p className="text-sm text-slate-400">
              {setupStatus.passcodeConfigured
                ? 'Enter the server ADMIN_SETUP_PASSCODE to promote your account.'
                : 'No administrator account exists in the database yet. Claim the first admin slot once.'}
            </p>

            {error && (
              <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-sm text-red-300">
                {error}
              </div>
            )}

            {setupStatus.passcodeConfigured && (
              <input
                type="password"
                required
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter ADMIN_SETUP_PASSCODE"
                className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            )}

            <button
              type="submit"
              disabled={claiming}
              className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {claiming ? 'Updating Role...' : 'Claim Admin Access'}
            </button>
          </form>
        )}
      </div>
    );
  }

  const handleToggleRole = async (targetId: string, nextRole: 'user' | 'admin') => {
    setRoleUpdatingId(targetId);
    setError(null);
    try {
      await apiRequest(`/api/admin/users/${targetId}/role`, {
        method: 'PATCH',
        token,
        body: { role: nextRole },
      });
      await loadAdminOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    } finally {
      setRoleUpdatingId(null);
    }
  };

  const handleRunSchemaTest = async () => {
    setTestingSchema(true);
    setError(null);
    try {
      const res = await apiRequest('/api/admin/inspector/test-schema-validation', {
        method: 'POST',
        token,
      });
      setSchemaTestResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Schema test failed.');
    } finally {
      setTestingSchema(false);
    }
  };

  const handleRunExplain = async () => {
    setRunningExplain(true);
    setError(null);
    try {
      const res = await apiRequest<ExplainResponse>('/api/admin/inspector/explain', { token });
      setExplainData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Explain query failed.');
    } finally {
      setRunningExplain(false);
    }
  };

  const handleRunRollback = async () => {
    setRunningRollback(true);
    setError(null);
    try {
      const res = await apiRequest<NonNullable<typeof rollbackResult>>(
        '/api/admin/inspector/test-session-rollback',
        { method: 'POST', token }
      );
      setRollbackResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Session rollback test failed.');
    } finally {
      setRunningRollback(false);
    }
  };

  const handleRunConcurrency = async () => {
    setRunningConcurrency(true);
    setError(null);
    try {
      const res = await apiRequest<NonNullable<typeof concurrencyResult>>(
        '/api/admin/inspector/test-concurrency',
        { method: 'POST', token }
      );
      setConcurrencyResult(res);
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Concurrency test failed.');
    } finally {
      setRunningConcurrency(false);
    }
  };

  const handleRunBulkSeed = async () => {
    setRunningBulk(true);
    setError(null);
    try {
      const res = await apiRequest<NonNullable<typeof bulkResult>>(
        '/api/admin/inspector/bulk-seed',
        { method: 'POST', token }
      );
      setBulkResult(res);
      onDataMutated();
      void loadAdminOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk insertion failed.');
    } finally {
      setRunningBulk(false);
    }
  };

  const handleResolveRequest = async (reqId: string, action: 'approve' | 'reject') => {
    setResolvingId(reqId);
    setError(null);
    try {
      await apiRequest(`/api/admin/requests/${reqId}/resolve`, {
        method: 'POST',
        token,
        body: {
          action,
          adminNote: adminNotes[reqId]?.trim() || undefined,
        },
      });
      await loadServiceRequests();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve request.');
    } finally {
      setResolvingId(null);
    }
  };

  const allTabs: Array<{ id: InspectorTab; label: string; icon: typeof Users }> = [
    {
      id: 'requests',
      label: pendingRequestsCount > 0 ? `Approvals (${pendingRequestsCount})` : 'Approvals',
      icon: ClipboardCheck,
    },
    { id: 'rbac', label: 'Users & RBAC', icon: Users },
    { id: 'schemas', label: 'JSON Schema', icon: ShieldCheck },
    { id: 'indexes', label: 'Indexes & Explain', icon: Layers },
    { id: 'aggregation', label: 'Aggregation', icon: Terminal },
    { id: 'transactions', label: 'Sessions & Concurrency', icon: Zap },
    { id: 'bulk', label: '10k Bulk Insert', icon: Database },
  ];

  const tabs = diagnosticsOnly
    ? allTabs.filter((t) => t.id !== 'requests' && t.id !== 'rbac')
    : allTabs;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">
          {diagnosticsOnly ? 'MongoDB Diagnostics' : 'Admin & MongoDB Inspector'}
        </h2>
        <p className="text-sm text-slate-400">
          {diagnosticsOnly
            ? 'Live verification of JSON Schema validation, indexes, explain statistics, aggregations, sessions, atomic concurrency, and 10,000-row bulk operations.'
            : 'Live verification of JSON Schema validation, indexes, explain statistics, aggregations, sessions, atomic concurrency, RBAC, and 10,000-row bulk operations.'}
        </p>
      </div>

      {/* Sub-navigation Segmented Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#131A22] rounded-lg border border-[#222C38] w-fit">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'bg-[#1D2733] text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/35 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* 0. Pending Customer Approvals & Service Requests */}
      {activeTab === 'requests' && (
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#222C38] flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Customer Approval Queue
              </h3>
              <p className="text-xs text-slate-400">
                Approve or reject membership upgrades, account disablements, sub-account closures, and permanent card cancellations.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadServiceRequests()}
              disabled={loadingRequests}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">
              No service requests submitted yet.
            </div>
          ) : (
            <div className="divide-y divide-[#1C2530]">
              {requests.map((reqItem) => {
                const isPending = reqItem.status === 'pending';
                const busy = resolvingId === reqItem.id;
                return (
                  <div
                    key={reqItem.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-100 capitalize">
                          {reqItem.requestType.replace(/_/g, ' ')}
                        </span>
                        <span
                          className={`text-xs font-semibold capitalize ${
                            reqItem.status === 'approved'
                              ? 'text-emerald-400'
                              : reqItem.status === 'rejected'
                                ? 'text-red-400'
                                : 'text-amber-300'
                          }`}
                        >
                          · {reqItem.status}
                        </span>
                      </div>
                      <div className="text-xs text-slate-300">
                        Customer: <span className="font-medium">{reqItem.userName}</span> (
                        <span className="font-mono text-slate-400">{reqItem.userEmail}</span>)
                        {reqItem.targetLabel && (
                          <span className="font-mono text-emerald-400"> · {reqItem.targetLabel}</span>
                        )}
                      </div>
                      {reqItem.proposedMonthlyIncomePKR !== null && (
                        <div className="text-xs text-slate-400 font-mono tabular-nums">
                          Reported Monthly Income: {formatPKR(reqItem.proposedMonthlyIncomePKR)}
                        </div>
                      )}
                      <div className="text-xs text-slate-400">Reason: {reqItem.reason}</div>
                      {reqItem.adminNote && (
                        <div className="text-xs text-slate-400">Admin Note: {reqItem.adminNote}</div>
                      )}
                    </div>

                    {isPending && (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                        <input
                          type="text"
                          maxLength={200}
                          value={adminNotes[reqItem.id] || ''}
                          onChange={(e) =>
                            setAdminNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                          }
                          placeholder="Optional review note"
                          className="px-3 py-1.5 text-xs bg-[#0F141B] border border-[#263240] rounded-md text-slate-100 placeholder:text-slate-500"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResolveRequest(reqItem.id, 'approve')}
                          className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 rounded-md whitespace-nowrap cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResolveRequest(reqItem.id, 'reject')}
                          className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white rounded-md whitespace-nowrap cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 1. RBAC & Users Directory */}
      {activeTab === 'rbac' && (
        <div className="space-y-6">
          {overview && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
                <div className="text-xs font-medium text-slate-400">Registered Users</div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                  {overview.stats.usersCount.toLocaleString('en-US')}
                </div>
              </div>
              <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
                <div className="text-xs font-medium text-slate-400">Virtual Envelopes</div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                  {overview.stats.accountsCount.toLocaleString('en-US')}
                </div>
              </div>
              <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
                <div className="text-xs font-medium text-slate-400">Total Ledger Entries</div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
                  {overview.stats.transactionsCount.toLocaleString('en-US')}
                </div>
              </div>
            </div>
          )}

          <div className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#222C38] flex items-center justify-between gap-4">
              <h3 className="text-base font-semibold text-slate-100">User Accounts &amp; Roles</h3>
              <button
                type="button"
                onClick={() => void loadAdminOverview()}
                disabled={loadingOverview}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                    <th className="py-2.5 px-5">User</th>
                    <th className="py-2.5 px-5">Account #</th>
                    <th className="py-2.5 px-5">Tier &amp; Status</th>
                    <th className="py-2.5 px-5">Role</th>
                    <th className="py-2.5 px-5 text-right">Total Balance</th>
                    <th className="py-2.5 px-5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C2530] text-sm">
                  {overview?.users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#18212C]/70 transition-colors">
                      <td className="py-2.5 px-5">
                        <div className="font-medium text-slate-100">{u.name}</div>
                        <div className="font-mono text-xs text-slate-400">{u.email}</div>
                      </td>
                      <td className="py-2.5 px-5 font-mono text-xs text-slate-300 tabular-nums">
                        {u.accountNumber || '—'}
                      </td>
                      <td className="py-2.5 px-5 text-xs">
                        <span className="font-medium text-slate-200">{u.membershipTier}</span>
                        <span className="text-slate-500"> · </span>
                        <span
                          className={
                            u.accountStatus === 'active' ? 'text-emerald-400' : 'text-amber-300'
                          }
                        >
                          {u.accountStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-5 text-xs font-medium text-emerald-400 capitalize">
                        {u.role}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-100">
                        {formatPKR(u.totalBalance)}
                      </td>
                      <td className="py-2.5 px-5 text-right">
                        <button
                          type="button"
                          disabled={roleUpdatingId === u.id}
                          onClick={() =>
                            void handleToggleRole(u.id, u.role === 'admin' ? 'user' : 'admin')
                          }
                          className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {roleUpdatingId === u.id
                            ? 'Updating...'
                            : u.role === 'admin'
                              ? 'Set Regular User'
                              : 'Promote to Admin'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Optional: MongoDB Atlas Read-Only Database Role
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Optional privileged setup: create a dedicated read-only user in MongoDB Atlas Database Access (or via mongosh connected to Atlas) for auditing without write privileges:
                </p>
              </div>
              <CopySnippetButton text={READONLY_MONGOSH_SNIPPET} label="Copy Command" />
            </div>
            <pre className="p-4 bg-[#0B0F14] text-emerald-300 rounded-lg font-mono text-xs overflow-x-auto leading-relaxed">
              {READONLY_MONGOSH_SNIPPET}
            </pre>
          </div>
        </div>
      )}

      {/* 2. JSON Schema Validation */}
      {activeTab === 'schemas' && (
        <div className="space-y-6">
          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  Test Server-Side $jsonSchema Rejection
                </h3>
                <p className="mt-1 text-sm text-slate-400">
                  Attempts to insert a negative PKR amount (-500) and invalid type into MongoDB so the collection validator rejects it.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunSchemaTest}
                disabled={testingSchema}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                {testingSchema ? 'Testing...' : 'Run Validation Rejection Test'}
              </button>
            </div>

            {Boolean(schemaTestResult) && (
              <div className="mt-5 pt-4 border-t border-[#222C38] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400">MongoDB Validator Response</span>
                  <CopySnippetButton text={JSON.stringify(schemaTestResult, null, 2)} />
                </div>
                <pre className="p-4 bg-[#0B0F14] text-emerald-300 rounded-lg font-mono text-xs overflow-x-auto leading-relaxed">
                  {JSON.stringify(schemaTestResult, null, 2)}
                </pre>
              </div>
            )}
          </div>

          <div className="space-y-4">
            {schemas.map((s) => {
              const formatted = JSON.stringify(s.validator, null, 2);
              return (
                <div key={s.collection} className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1E2732]">
                    <div>
                      <h4 className="font-mono text-sm font-semibold text-slate-100">
                        {s.collection}
                      </h4>
                      <span className="text-xs text-slate-400 font-mono">
                        level: {s.validationLevel} · action: {s.validationAction}
                      </span>
                    </div>
                    <CopySnippetButton text={formatted} />
                  </div>
                  <pre className="p-4 bg-[#0B0F14] rounded-lg font-mono text-xs text-slate-300 overflow-x-auto leading-relaxed">
                    {formatted}
                  </pre>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Indexes & Query Explain */}
      {activeTab === 'indexes' && (
        <div className="space-y-6">
          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  Query Optimization Benchmark (explain executionStats)
                </h3>
                <p className="mt-1 text-sm text-slate-400">
                  Runs .explain(&quot;executionStats&quot;) before adding the compound index {'{ userId: 1, amount: -1 }'} and again immediately after creating it, comparing totalDocsExamined and execution time.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunExplain}
                disabled={runningExplain}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                {runningExplain ? 'Running explain()...' : 'Run Before / After Explain'}
              </button>
            </div>

            {explainData && (
              <div className="mt-5 pt-5 border-t border-[#222C38] space-y-5">
                <div className="font-mono text-xs text-slate-400">
                  {explainData.queryDescription} · Index Added: {explainData.indexAdded} ·{' '}
                  {explainData.totalDocumentsForUser.toLocaleString('en-US')} user docs
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#222C38] bg-[#0F141B] rounded-lg overflow-hidden">
                  {[
                    { title: 'Before Adding Index (COLLSCAN)', stats: explainData.beforeIndexPlan },
                    { title: 'After Adding Index (IXSCAN)', stats: explainData.afterIndexPlan },
                  ].map((panel) => (
                    <div key={panel.title} className="p-4">
                      <div className="text-sm font-semibold text-slate-100 mb-3">
                        {panel.title}
                      </div>
                      <dl className="grid grid-cols-2 gap-y-2 text-xs font-mono tabular-nums">
                        <dt className="text-slate-400">Leaf Scan Stage</dt>
                        <dd className="text-right font-semibold text-emerald-400">
                          {panel.stats.leafScanStage}
                        </dd>
                        <dt className="text-slate-400">Index Used</dt>
                        <dd className="text-right text-slate-200 truncate">
                          {panel.stats.indexUsed || 'None (Full Scan)'}
                        </dd>
                        <dt className="text-slate-400">Execution Time</dt>
                        <dd className="text-right text-slate-100">
                          {panel.stats.executionTimeMillis} ms
                        </dd>
                        <dt className="text-slate-400">Docs Examined</dt>
                        <dd className="text-right text-slate-100">
                          {panel.stats.totalDocsExamined.toLocaleString('en-US')}
                        </dd>
                        <dt className="text-slate-400">Keys Examined</dt>
                        <dd className="text-right text-slate-100">
                          {panel.stats.totalKeysExamined.toLocaleString('en-US')}
                        </dd>
                        <dt className="text-slate-400">Docs Returned</dt>
                        <dd className="text-right text-slate-100">
                          {panel.stats.nReturned.toLocaleString('en-US')}
                        </dd>
                      </dl>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-4">
            {indexesData.map((col) => (
              <div key={col.name} className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#222C38] font-mono text-sm font-semibold text-slate-100">
                  {col.name} indexes ({col.indexes.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                        <th className="py-2 px-5">Index Name</th>
                        <th className="py-2 px-5">Key Specification</th>
                        <th className="py-2 px-5">Constraint</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1C2530] text-xs font-mono">
                      {col.indexes.map((idx) => (
                        <tr key={idx.name} className="hover:bg-[#18212C]/70">
                          <td className="py-2.5 px-5 text-slate-100">{idx.name}</td>
                          <td className="py-2.5 px-5 text-emerald-300">{JSON.stringify(idx.key)}</td>
                          <td className="py-2.5 px-5 text-slate-400">
                            {idx.unique ? 'Unique' : Object.keys(idx.key).length > 1 ? 'Compound' : 'Single-field'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Aggregation Pipeline */}
      {activeTab === 'aggregation' && (
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                $match &rarr; $group &rarr; $lookup &rarr; $sort Pipeline Inspector
              </h3>
              <p className="text-sm text-slate-400">
                Live execution joining transactions with virtual_accounts via $lookup.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAggregation()}
              disabled={runningAgg}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-200 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-lg whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw className={`w-4 h-4 ${runningAgg ? 'animate-spin' : ''}`} />
              Re-run Pipeline
            </button>
          </div>

          {aggData && (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400">Pipeline Stages</span>
                  <CopySnippetButton text={JSON.stringify(aggData.pipelineDisplay, null, 2)} />
                </div>
                <pre className="p-4 bg-[#0B0F14] text-emerald-300 rounded-lg font-mono text-xs overflow-x-auto leading-relaxed">
                  {JSON.stringify(aggData.pipelineDisplay, null, 2)}
                </pre>
              </div>
              <div className="space-y-2 pt-2 border-t border-[#1E2732]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400 font-mono tabular-nums">
                    Output ({aggData.results.length} categories · {aggData.durationMs} ms)
                  </span>
                  <CopySnippetButton text={JSON.stringify(aggData.results, null, 2)} />
                </div>
                <pre className="p-4 bg-[#0B0F14] text-slate-200 rounded-lg font-mono text-xs overflow-x-auto leading-relaxed">
                  {JSON.stringify(aggData.results, null, 2)}
                </pre>
              </div>
            </>
          )}
        </div>
      )}

      {/* 5. Multi-Document Sessions & Atomic Concurrency */}
      {activeTab === 'transactions' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Multi-Document Session Rollback
              </h3>
              <p className="mt-1 text-sm text-slate-400 leading-relaxed">
                Starts a MongoDB session, credits +10,000 PKR in Step 1, triggers a schema error in Step 2, and verifies Step 1 rolls back completely.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunRollback}
              disabled={runningRollback}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {runningRollback ? 'Running Session Test...' : 'Test Session Rollback'}
            </button>

            {rollbackResult && (
              <div className="pt-4 border-t border-[#222C38] space-y-2 text-xs font-mono tabular-nums">
                <div className="font-semibold text-emerald-400">
                  {rollbackResult.supportsTransactions
                    ? `Rollback Verified: ${rollbackResult.rolledBack ? 'YES (Atomic Abort)' : 'NO'}`
                    : 'Transactions Unsupported on Current Deployment'}
                </div>
                <div className="text-slate-300">
                  Balance Before: {formatPKR(rollbackResult.balanceBefore)}
                </div>
                <div className="text-slate-300">
                  Balance After: {formatPKR(rollbackResult.balanceAfter)}
                </div>
                <div className="text-slate-400 break-words leading-relaxed">
                  {rollbackResult.supportsTransactions ? 'Abort Reason: ' : 'Note: '}
                  {rollbackResult.rollbackReason}
                </div>
              </div>
            )}
          </div>

          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Atomic Concurrency Protection
              </h3>
              <p className="mt-1 text-sm text-slate-400 leading-relaxed">
                Fires two simultaneous Promise.all spends for the entire PKR 1,000 balance of an isolated probe account using {'{ balance: { $gte: 1000 } }'}.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunConcurrency}
              disabled={runningConcurrency}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {runningConcurrency ? 'Simulating Race...' : 'Run Concurrent Spend Test'}
            </button>

            {concurrencyResult && (
              <div className="pt-4 border-t border-[#222C38] space-y-2 text-xs font-mono tabular-nums">
                <div className="font-semibold text-emerald-400">
                  Double-Spend Prevented: {concurrencyResult.preventedDoubleSpend ? 'YES' : 'NO'}
                </div>
                <div className="text-slate-300">
                  Succeeded Workers: {concurrencyResult.succeededCount} / 2 · Final Probe Balance:{' '}
                  {formatPKR(concurrencyResult.finalProbeBalance)}
                </div>
                <div className="divide-y divide-[#1C2530] pt-1">
                  {concurrencyResult.results.map((r) => (
                    <div key={r.worker} className="py-1.5 text-slate-300">
                      <span className="font-semibold text-slate-100">{r.worker}:</span> {r.status} —{' '}
                      {r.reason}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. 10,000-Row Bulk Insert & Pagination Benchmark */}
      {activeTab === 'bulk' && (
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                10,000-Transaction Bulk Insert &amp; Paginated Query Benchmark
              </h3>
              <p className="mt-1 text-sm text-slate-400 leading-relaxed">
                Inserts 10,000 schema-valid PKR transactions via unordered insertMany and applies matching integer balance updates inside a session so ledger invariants remain exact.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunBulkSeed}
              disabled={runningBulk}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
            >
              <Database className="w-4 h-4" />
              {runningBulk ? 'Inserting 10,000 Rows...' : 'Insert 10,000 Transactions'}
            </button>
          </div>

          {bulkResult && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#222C38] border-t border-[#222C38] pt-5">
              <div className="py-2 sm:px-4 first:pl-0">
                <div className="text-xs text-slate-400">Inserted Rows</div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-100 tabular-nums">
                  {bulkResult.insertedCount.toLocaleString('en-US')}
                </div>
              </div>
              <div className="py-2 sm:px-4">
                <div className="text-xs text-slate-400">Bulk Insert Time</div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-100 tabular-nums">
                  {bulkResult.insertDurationMs} ms
                </div>
              </div>
              <div className="py-2 sm:px-4">
                <div className="text-xs text-slate-400">Page-1 Retrieval Time</div>
                <div className="mt-1 font-mono text-xl font-semibold text-emerald-400 tabular-nums">
                  {bulkResult.paginatedQueryMs} ms
                </div>
              </div>
              <div className="py-2 sm:px-4 last:pr-0">
                <div className="text-xs text-slate-400">User Total Transactions</div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-100 tabular-nums">
                  {bulkResult.totalUserTransactions.toLocaleString('en-US')}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
