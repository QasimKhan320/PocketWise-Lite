import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  CreditCard,
  Database,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import { AdminInspectorView } from './AdminInspectorView.tsx';
import { BrandLogoMark } from './BrandLogoMark.tsx';
import {
  ADMIN_ROLE_PRESETS,
  ADMIN_SCOPE_META,
  AdminCardSummary,
  AdminOverviewResponse,
  AdminScope,
  AdminSubAccountSummary,
  AdminTeamMember,
  AdminCustomerSummary,
  ServiceRequestItem,
  SupportTicketItem,
  SupportTicketStatus,
  UserProfile,
} from '../types.ts';

interface AdminPortalViewProps {
  token: string;
  user: UserProfile;
  onSignOut: () => void;
  onToast: (msg: string) => void;
  onProcessingChange?: (active: boolean, label?: string) => void;
}

type AdminSection =
  | 'overview'
  | 'approvals'
  | 'customers'
  | 'complaints'
  | 'team'
  | 'diagnostics';

export function AdminPortalView({
  token,
  user,
  onSignOut,
  onToast,
  onProcessingChange,
}: AdminPortalViewProps) {
  const myScopes = useMemo<AdminScope[]>(
    () =>
      user.adminScopes && user.adminScopes.length > 0
        ? user.adminScopes
        : ['approvals', 'customers', 'complaints', 'team', 'diagnostics'],
    [user.adminScopes]
  );

  const hasScope = useCallback((s: AdminScope) => myScopes.includes(s), [myScopes]);

  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Overview
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);

  // Approvals
  const [requests, setRequests] = useState<ServiceRequestItem[]>([]);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  // Customers Governance
  const [govTab, setGovTab] = useState<'customers' | 'sub_accounts' | 'cards'>('customers');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customers, setCustomers] = useState<AdminCustomerSummary[]>([]);
  const [subAccounts, setSubAccounts] = useState<AdminSubAccountSummary[]>([]);
  const [cards, setCards] = useState<AdminCardSummary[]>([]);

  // Feedback & Complaints
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>('');
  const [ticketKindFilter, setTicketKindFilter] = useState<string>('');
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});
  const [ticketStatuses, setTicketStatuses] = useState<Record<string, SupportTicketStatus>>({});

  // Admin Team & Scopes
  const [admins, setAdmins] = useState<AdminTeamMember[]>([]);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newAdminPreset, setNewAdminPreset] = useState<string>('Operations Admin');
  const [newAdminCustomRole, setNewAdminCustomRole] = useState('Operations Admin');
  const [newAdminScopes, setNewAdminScopes] = useState<AdminScope[]>(
    ADMIN_ROLE_PRESETS['Operations Admin']
  );
  const [editingAdminId, setEditingAdminId] = useState<string | null>(null);
  const [editRoleLabel, setEditRoleLabel] = useState('');
  const [editScopes, setEditScopes] = useState<AdminScope[]>([]);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await apiRequest<AdminOverviewResponse>('/api/admin/overview', { token });
      setOverview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setLoadingOverview(false);
    }
  }, [token]);

  const loadRequests = useCallback(async () => {
    if (!hasScope('approvals')) return;
    try {
      const res = await apiRequest<{ requests: ServiceRequestItem[] }>('/api/admin/requests', {
        token,
      });
      setRequests(res.requests);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load approval queue.');
    }
  }, [token, hasScope]);

  const loadGovernance = useCallback(async () => {
    if (!hasScope('customers')) return;
    try {
      const res = await apiRequest<{
        customers: AdminCustomerSummary[];
        subAccounts: AdminSubAccountSummary[];
        cards: AdminCardSummary[];
      }>('/api/admin/customers', { token });
      setCustomers(res.customers);
      setSubAccounts(res.subAccounts);
      setCards(res.cards);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customer accounts.');
    }
  }, [token, hasScope]);

  const loadTickets = useCallback(async () => {
    if (!hasScope('complaints')) return;
    try {
      const params = new URLSearchParams();
      if (ticketStatusFilter) params.set('status', ticketStatusFilter);
      if (ticketKindFilter) params.set('kind', ticketKindFilter);
      const q = params.toString();
      const res = await apiRequest<{ tickets: SupportTicketItem[] }>(
        `/api/admin/tickets${q ? `?${q}` : ''}`,
        { token }
      );
      setTickets(res.tickets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load feedback and complaints.');
    }
  }, [token, hasScope, ticketStatusFilter, ticketKindFilter]);

  const loadAdmins = useCallback(async () => {
    if (!hasScope('team')) return;
    try {
      const res = await apiRequest<{ admins: AdminTeamMember[] }>('/api/admin/admins', { token });
      setAdmins(res.admins);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin team.');
    }
  }, [token, hasScope]);

  useEffect(() => {
    setError(null);
    if (section === 'overview') void loadOverview();
    if (section === 'approvals') void loadRequests();
    if (section === 'customers') void loadGovernance();
    if (section === 'complaints') void loadTickets();
    if (section === 'team') void loadAdmins();
  }, [section, loadOverview, loadRequests, loadGovernance, loadTickets, loadAdmins]);

  const handleResolveRequest = async (id: string, action: 'approve' | 'reject') => {
    setResolvingId(id);
    setError(null);
    onProcessingChange?.(true, action === 'approve' ? 'Approving request...' : 'Rejecting request...');
    try {
      await apiRequest(`/api/admin/requests/${id}/resolve`, {
        method: 'POST',
        token,
        body: { action, adminNote: adminNotes[id]?.trim() || undefined },
      });
      onToast(`Service request ${action === 'approve' ? 'approved' : 'rejected'}.`);
      await Promise.all([loadRequests(), loadOverview()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve request.');
    } finally {
      setResolvingId(null);
      onProcessingChange?.(false);
    }
  };

  const handleToggleCustomer = async (c: AdminCustomerSummary) => {
    const nextStatus = c.accountStatus === 'disabled' ? 'active' : 'disabled';
    try {
      await apiRequest(`/api/admin/customers/${c.id}/status`, {
        method: 'PATCH',
        token,
        body: { status: nextStatus },
      });
      onToast(`Customer ${c.name} is now ${nextStatus}.`);
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update customer status.');
    }
  };

  const handleToggleSubAccount = async (s: AdminSubAccountSummary) => {
    const nextStatus = s.status === 'active' ? 'temporarily_disabled' : 'active';
    try {
      await apiRequest(`/api/admin/sub-accounts/${s.id}/status`, {
        method: 'PATCH',
        token,
        body: { status: nextStatus },
      });
      onToast(`Sub-account "${s.name}" updated to ${nextStatus.replace(/_/g, ' ')}.`);
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update sub-account status.');
    }
  };

  const handleToggleCard = async (card: AdminCardSummary) => {
    const nextStatus = card.status === 'active' ? 'temporarily_disabled' : 'active';
    try {
      await apiRequest(`/api/admin/cards/${card.id}/status`, {
        method: 'PATCH',
        token,
        body: { status: nextStatus },
      });
      onToast(`Card ${card.maskedNumber} updated to ${nextStatus.replace(/_/g, ' ')}.`);
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update card status.');
    }
  };

  const handleUpdateTicket = async (t: SupportTicketItem) => {
    const nextStatus = ticketStatuses[t.id] || (t.status === 'open' ? 'resolved' : t.status);
    const reply = (ticketReplies[t.id] ?? t.adminReply ?? '').trim();
    onProcessingChange?.(true, 'Updating ticket...');
    try {
      await apiRequest(`/api/admin/tickets/${t.id}`, {
        method: 'PATCH',
        token,
        body: { status: nextStatus, adminReply: reply || undefined },
      });
      onToast(`Updated ticket ${t.ticketNumber}.`);
      await Promise.all([loadTickets(), loadOverview()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update ticket.');
    } finally {
      onProcessingChange?.(false);
    }
  };

  const handleCreateAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    onProcessingChange?.(true, 'Creating administrator...');
    try {
      await apiRequest('/api/admin/admins', {
        method: 'POST',
        token,
        body: {
          name: newAdminName.trim(),
          email: newAdminEmail.trim(),
          password: newAdminPassword,
          adminRoleLabel: newAdminCustomRole.trim() || newAdminPreset,
          adminScopes: newAdminScopes,
        },
      });
      onToast(`Added administrator ${newAdminName.trim()}.`);
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      await Promise.all([loadAdmins(), loadOverview()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create administrator.');
    } finally {
      onProcessingChange?.(false);
    }
  };

  const handleSaveAdminEdit = async (adminId: string) => {
    setError(null);
    try {
      await apiRequest(`/api/admin/admins/${adminId}`, {
        method: 'PATCH',
        token,
        body: {
          adminRoleLabel: editRoleLabel.trim(),
          adminScopes: editScopes,
        },
      });
      onToast('Administrator scopes updated.');
      setEditingAdminId(null);
      await loadAdmins();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admin permissions.');
    }
  };

  const navItems: Array<{
    id: AdminSection;
    label: string;
    icon: typeof LayoutDashboard;
    allowed: boolean;
  }> = [
    { id: 'overview', label: 'Bank Overview', icon: LayoutDashboard, allowed: true },
    {
      id: 'approvals',
      label:
        overview && overview.stats.pendingRequestsCount > 0
          ? `Approvals (${overview.stats.pendingRequestsCount})`
          : 'Approvals Queue',
      icon: ClipboardCheck,
      allowed: hasScope('approvals'),
    },
    { id: 'customers', label: 'Customers & Cards', icon: Users, allowed: hasScope('customers') },
    {
      id: 'complaints',
      label:
        overview && overview.stats.openTicketsCount > 0
          ? `Feedback (${overview.stats.openTicketsCount})`
          : 'Feedback & Complaints',
      icon: MessageSquareWarning,
      allowed: hasScope('complaints'),
    },
    { id: 'team', label: 'Admin Team', icon: UserPlus, allowed: hasScope('team') },
    { id: 'diagnostics', label: 'MongoDB Diagnostics', icon: Database, allowed: hasScope('diagnostics') },
  ];

  const filteredCustomers = customers.filter((c) => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.accountNumber.includes(q)
    );
  });

  const renderSidebar = (closeMobile?: () => void) => (
    <>
      <div className="px-3 py-4 flex-1 overflow-y-auto">
        <div className="px-3 mb-2 text-xs font-medium text-emerald-400">Admin Console</div>
        <nav className="space-y-0.5" aria-label="Admin navigation">
          {navItems
            .filter((item) => item.allowed)
            .map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    closeMobile?.();
                  }}
                  className={`relative w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-emerald-500/12 text-slate-100'
                      : 'text-slate-400 hover:bg-[#18212C] hover:text-slate-100'
                  }`}
                >
                  {active && (
                    <span className="absolute right-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-emerald-400" />
                  )}
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
        </nav>
      </div>

      <div className="p-3 border-t border-[#222C38] space-y-2.5">
        <div className="px-2">
          <div className="text-xs font-semibold text-slate-100 truncate">{user.name}</div>
          <div className="text-[11px] text-emerald-400 truncate">
            {user.adminRoleLabel || 'Super Admin'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 truncate">{user.email}</div>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-[#18212C] hover:text-slate-100 rounded-lg border border-[#222C38] cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 text-slate-400" />
          <span>Sign Out</span>
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex">
      {/* Desktop Admin Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-[#131A22] border-r border-[#222C38] sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#222C38] shrink-0">
          <BrandLogoMark />
          <div>
            <div className="text-sm font-bold text-slate-100">PocketWise Lite</div>
            <div className="text-[11px] font-mono text-emerald-400">Administrator Portal</div>
          </div>
        </div>
        {renderSidebar()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative w-64 bg-[#131A22] border-r border-[#222C38] flex flex-col z-50 h-full">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#222C38]">
              <span className="text-sm font-bold text-slate-100">Admin Portal</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebar(() => setMobileNavOpen(false))}
          </aside>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-[#0B0F14]/92 backdrop-blur-sm border-b border-[#222C38] px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 text-slate-300 bg-[#131A22] border border-[#263240] rounded-lg"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-lg font-semibold text-slate-100">
              {navItems.find((i) => i.id === section)?.label || 'Admin Console'}
            </h1>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span className="hidden sm:inline font-mono">
              Scopes: {myScopes.join(', ')}
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto space-y-6">
          {error && (
            <div role="alert" className="px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* 1. OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
                  <div className="text-xs text-slate-400">Customers</div>
                  <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                    {overview?.stats.usersCount ?? (loadingOverview ? '...' : 0)}
                  </div>
                </div>
                <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
                  <div className="text-xs text-slate-400">Active Sub-accounts</div>
                  <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                    {overview?.stats.subAccountsCount ?? 0}
                  </div>
                </div>
                <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
                  <div className="text-xs text-slate-400">Pending Approvals</div>
                  <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-300 tabular-nums">
                    {overview?.stats.pendingRequestsCount ?? 0}
                  </div>
                </div>
                <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
                  <div className="text-xs text-slate-400">Open Feedback &amp; Complaints</div>
                  <div className="mt-1.5 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
                    {overview?.stats.openTicketsCount ?? 0}
                  </div>
                </div>
              </div>

              <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-3">
                <h2 className="text-base font-semibold text-slate-100">
                  Governance Role &amp; Active Permissions
                </h2>
                <p className="text-xs text-slate-400">
                  Signed in as <strong className="text-slate-200">{user.name}</strong> ({user.adminRoleLabel || 'Super Admin'}). Administrators operate strictly in governance mode without personal bank accounts or envelopes.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                  {ADMIN_SCOPE_META.map((sc) => {
                    const enabled = hasScope(sc.id);
                    return (
                      <div
                        key={sc.id}
                        className={`p-3.5 rounded-lg border ${
                          enabled
                            ? 'bg-[#0F141B] border-emerald-500/35'
                            : 'bg-[#0F141B]/50 border-[#222C38] opacity-55'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-semibold">
                          <span className="text-slate-100">{sc.label}</span>
                          {enabled ? (
                            <span className="text-emerald-400">Active</span>
                          ) : (
                            <Lock className="w-3.5 h-3.5 text-slate-500" />
                          )}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-400">{sc.description}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 2. APPROVALS QUEUE */}
          {section === 'approvals' && hasScope('approvals') && (
            <div className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-[#222C38] flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">Customer Approval Queue</h2>
                  <p className="text-xs text-slate-400">
                    Review membership tier upgrades, main account closures, sub-account closures, and card cancellation requests.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadRequests()}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-slate-100 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>
              {requests.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">
                  No service requests pending or recorded.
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
                        <div className="space-y-1">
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
                            {reqItem.userName} (<span className="font-mono">{reqItem.userEmail}</span>)
                            {reqItem.targetLabel && (
                              <span className="font-mono text-emerald-400"> · {reqItem.targetLabel}</span>
                            )}
                          </div>
                          {reqItem.proposedMonthlyIncomePKR !== null && (
                            <div className="text-xs font-mono text-slate-400">
                              Reported Income: {formatPKR(reqItem.proposedMonthlyIncomePKR)}
                            </div>
                          )}
                          <div className="text-xs text-slate-400">Reason: {reqItem.reason}</div>
                          {reqItem.adminNote && (
                            <div className="text-xs text-slate-400">Note: {reqItem.adminNote}</div>
                          )}
                        </div>
                        {isPending && (
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                            <input
                              type="text"
                              value={adminNotes[reqItem.id] || ''}
                              onChange={(e) =>
                                setAdminNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                              }
                              placeholder="Optional note"
                              className="px-3 py-1.5 text-xs bg-[#0F141B] border border-[#263240] rounded-md text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleResolveRequest(reqItem.id, 'approve')}
                              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-md cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleResolveRequest(reqItem.id, 'reject')}
                              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white rounded-md cursor-pointer"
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

          {/* 3. CUSTOMERS, SUB-ACCOUNTS & CARDS */}
          {section === 'customers' && hasScope('customers') && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-[#131A22] border border-[#222C38] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setGovTab('customers')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      govTab === 'customers' ? 'bg-[#1D2733] text-slate-100' : 'text-slate-400'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    Customers ({customers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setGovTab('sub_accounts')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      govTab === 'sub_accounts' ? 'bg-[#1D2733] text-slate-100' : 'text-slate-400'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Sub-accounts ({subAccounts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setGovTab('cards')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      govTab === 'cards' ? 'bg-[#1D2733] text-slate-100' : 'text-slate-400'
                    }`}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    Cards ({cards.length})
                  </button>
                </div>

                {govTab === 'customers' && (
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="Search name, email, or 14-digit #"
                    className="px-3.5 py-1.5 text-xs bg-[#131A22] border border-[#222C38] rounded-lg text-slate-100 w-64"
                  />
                )}
              </div>

              <div className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-x-auto">
                {govTab === 'customers' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                        <th className="py-2.5 px-4">Customer</th>
                        <th className="py-2.5 px-4">14-Digit Account</th>
                        <th className="py-2.5 px-4">Tier</th>
                        <th className="py-2.5 px-4">Sub / Cards</th>
                        <th className="py-2.5 px-4 text-right">Balance</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1C2530] text-sm">
                      {filteredCustomers.map((c) => (
                        <tr key={c.id} className="hover:bg-[#18212C]/70">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-100">{c.name}</div>
                            <div className="text-xs font-mono text-slate-400">{c.email}</div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-xs text-slate-300">
                            {c.accountNumber}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-200">{c.membershipTier}</td>
                          <td className="py-2.5 px-4 text-xs font-mono text-slate-400">
                            {c.subAccountsCount} subs · {c.cardsCount} cards
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                            {formatPKR(c.totalBalance)}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-xs font-semibold capitalize ${
                              c.accountStatus === 'active' ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {c.accountStatus.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => void handleToggleCustomer(c)}
                              className="px-3 py-1 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] rounded-md text-slate-200 cursor-pointer"
                            >
                              {c.accountStatus === 'disabled' ? 'Reactivate' : 'Disable'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {govTab === 'sub_accounts' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                        <th className="py-2.5 px-4">Sub-account</th>
                        <th className="py-2.5 px-4">Owner</th>
                        <th className="py-2.5 px-4">16-Digit Number</th>
                        <th className="py-2.5 px-4 text-right">Balance</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1C2530] text-sm">
                      {subAccounts.map((s) => (
                        <tr key={s.id} className="hover:bg-[#18212C]/70">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-100">{s.name}</div>
                            {s.delegateEmail && (
                              <div className="text-xs font-mono text-slate-400">
                                Delegate: {s.delegateEmail}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-300">{s.ownerName}</td>
                          <td className="py-2.5 px-4 font-mono text-xs text-slate-300">
                            {s.subAccountNumber}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                            {formatPKR(s.balance)}
                          </td>
                          <td className="py-2.5 px-4 text-xs capitalize text-slate-300">
                            {s.status.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {s.status !== 'permanently_disabled' && (
                              <button
                                type="button"
                                onClick={() => void handleToggleSubAccount(s)}
                                className="px-3 py-1 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] rounded-md text-slate-200 cursor-pointer"
                              >
                                {s.status === 'active' ? 'Freeze' : 'Unfreeze'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {govTab === 'cards' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                        <th className="py-2.5 px-4">Card</th>
                        <th className="py-2.5 px-4">Owner</th>
                        <th className="py-2.5 px-4">Scope</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1C2530] text-sm">
                      {cards.map((card) => (
                        <tr key={card.id} className="hover:bg-[#18212C]/70">
                          <td className="py-2.5 px-4">
                            <div className="font-mono text-xs text-slate-100">
                              {card.brand} · {card.maskedNumber}
                            </div>
                            <div className="text-xs text-slate-400">{card.cardholderName}</div>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-300">{card.ownerName}</td>
                          <td className="py-2.5 px-4 text-xs capitalize text-slate-400">
                            {card.scopeType.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2.5 px-4 text-xs capitalize text-slate-300">
                            {card.status.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {card.status !== 'permanently_disabled' && (
                              <button
                                type="button"
                                onClick={() => void handleToggleCard(card)}
                                className="px-3 py-1 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] rounded-md text-slate-200 cursor-pointer"
                              >
                                {card.status === 'active' ? 'Freeze' : 'Unfreeze'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* 4. FEEDBACK & COMPLAINTS */}
          {section === 'complaints' && hasScope('complaints') && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={ticketKindFilter}
                    onChange={(e) => setTicketKindFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs bg-[#131A22] border border-[#222C38] rounded-lg text-slate-200"
                  >
                    <option value="">All Types</option>
                    <option value="complaint">Complaints</option>
                    <option value="feedback">Feedback</option>
                  </select>
                  <select
                    value={ticketStatusFilter}
                    onChange={(e) => setTicketStatusFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs bg-[#131A22] border border-[#222C38] rounded-lg text-slate-200"
                  >
                    <option value="">All Statuses</option>
                    <option value="open">Open</option>
                    <option value="in_review">In Review</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => void loadTickets()}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-slate-100 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>

              <div className="bg-[#131A22] border border-[#222C38] rounded-xl divide-y divide-[#1C2530]">
                {tickets.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-400">
                    No customer feedback or complaints matching the selected filter.
                  </div>
                ) : (
                  tickets.map((t) => (
                    <div key={t.id} className="p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-mono text-slate-400">
                          {t.ticketNumber} · <span className="capitalize text-emerald-400">{t.kind}</span> ·{' '}
                          {t.category} · Priority: {t.priority}
                        </div>
                        <div className="text-xs text-slate-300">
                          {t.userName} ({t.userEmail})
                        </div>
                      </div>
                      <div className="text-sm font-semibold text-slate-100">{t.subject}</div>
                      <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap">{t.message}</p>

                      <div className="pt-2 flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
                        <select
                          value={ticketStatuses[t.id] || t.status}
                          onChange={(e) =>
                            setTicketStatuses((prev) => ({
                              ...prev,
                              [t.id]: e.target.value as SupportTicketStatus,
                            }))
                          }
                          className="px-3 py-1.5 text-xs bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                        >
                          <option value="open">Open</option>
                          <option value="in_review">In Review</option>
                          <option value="resolved">Resolved</option>
                          <option value="closed">Closed</option>
                        </select>

                        <input
                          type="text"
                          value={ticketReplies[t.id] ?? t.adminReply ?? ''}
                          onChange={(e) =>
                            setTicketReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                          }
                          placeholder="Write official reply to customer..."
                          className="flex-1 px-3 py-1.5 text-xs bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                        />

                        <button
                          type="button"
                          onClick={() => void handleUpdateTicket(t)}
                          className="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          Save Response
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 5. ADMIN TEAM & SCOPES */}
          {section === 'team' && hasScope('team') && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={handleCreateAdmin}
                className="lg:col-span-5 bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-emerald-400" />
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">Add Administrator</h2>
                    <p className="text-xs text-slate-400">
                      Pick a role preset and customize exact module scopes.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Full Name</label>
                  <input
                    type="text"
                    required
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    placeholder="Sana Tariq"
                    className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
                  <input
                    type="email"
                    required
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    placeholder="sana.admin@pocketwise.pk"
                    className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Role Preset</label>
                    <select
                      value={newAdminPreset}
                      onChange={(e) => {
                        const preset = e.target.value;
                        setNewAdminPreset(preset);
                        if (preset !== 'Custom') {
                          setNewAdminCustomRole(preset);
                          setNewAdminScopes(ADMIN_ROLE_PRESETS[preset] || []);
                        }
                      }}
                      className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    >
                      {Object.keys(ADMIN_ROLE_PRESETS).map((preset) => (
                        <option key={preset} value={preset}>
                          {preset}
                        </option>
                      ))}
                      <option value="Custom">Custom Role</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Role Title</label>
                    <input
                      type="text"
                      required
                      maxLength={60}
                      value={newAdminCustomRole}
                      onChange={(e) => setNewAdminCustomRole(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-slate-300">Module Scopes</span>
                  <div className="space-y-1.5">
                    {ADMIN_SCOPE_META.map((sc) => {
                      const checked = newAdminScopes.includes(sc.id);
                      return (
                        <label
                          key={sc.id}
                          className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#0F141B] border border-[#222C38] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setNewAdminPreset('Custom');
                              setNewAdminScopes((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, sc.id]))
                                  : prev.filter((item) => item !== sc.id)
                              );
                            }}
                            className="mt-0.5 accent-emerald-500"
                          />
                          <div>
                            <div className="text-xs font-medium text-slate-100">{sc.label}</div>
                            <div className="text-[11px] text-slate-400">{sc.description}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={newAdminScopes.length === 0}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Admin Account
                </button>
              </form>

              <div className="lg:col-span-7 bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-[#222C38] flex items-center justify-between">
                  <h3 className="text-base font-semibold text-slate-100">
                    Administrator Directory ({admins.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => void loadAdmins()}
                    className="text-xs text-slate-300 hover:text-slate-100 cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                <div className="divide-y divide-[#1C2530]">
                  {admins.map((adm) => {
                    const isEditing = editingAdminId === adm.id;
                    return (
                      <div key={adm.id} className="p-5 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-sm font-semibold text-slate-100">{adm.name}</div>
                            <div className="text-xs font-mono text-slate-400">{adm.email}</div>
                            <div className="mt-1 text-xs font-medium text-emerald-400">
                              {adm.adminRoleLabel}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingAdminId(null);
                              } else {
                                setEditingAdminId(adm.id);
                                setEditRoleLabel(adm.adminRoleLabel);
                                setEditScopes(adm.adminScopes);
                              }
                            }}
                            className="px-3 py-1.5 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] rounded-md text-slate-200 cursor-pointer"
                          >
                            {isEditing ? 'Cancel' : 'Edit Scopes'}
                          </button>
                        </div>

                        {!isEditing ? (
                          <div className="text-xs font-mono text-slate-400">
                            Scopes: {adm.adminScopes.join(' · ')}
                          </div>
                        ) : (
                          <div className="p-3.5 bg-[#0F141B] border border-[#263240] rounded-lg space-y-3">
                            <input
                              type="text"
                              value={editRoleLabel}
                              onChange={(e) => setEditRoleLabel(e.target.value)}
                              className="w-full px-3 py-1.5 text-xs bg-[#131A22] border border-[#263240] rounded-md text-slate-100"
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {ADMIN_SCOPE_META.map((sc) => (
                                <label key={sc.id} className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={editScopes.includes(sc.id)}
                                    onChange={(e) =>
                                      setEditScopes((prev) =>
                                        e.target.checked
                                          ? Array.from(new Set([...prev, sc.id]))
                                          : prev.filter((s) => s !== sc.id)
                                      )
                                    }
                                    className="accent-emerald-500"
                                  />
                                  <span>{sc.label}</span>
                                </label>
                              ))}
                            </div>
                            <button
                              type="button"
                              disabled={editScopes.length === 0}
                              onClick={() => void handleSaveAdminEdit(adm.id)}
                              className="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-md cursor-pointer"
                            >
                              Save Changes
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 6. MONGODB DIAGNOSTICS */}
          {section === 'diagnostics' && hasScope('diagnostics') && (
            <AdminInspectorView
              token={token}
              user={user}
              diagnosticsOnly
              onUserUpdated={() => {}}
              onDataMutated={() => void loadOverview()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
