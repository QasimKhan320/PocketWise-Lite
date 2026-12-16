import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  Bot,
  CheckCircle2,
  CreditCard,
  FileText,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  Repeat,
  Search,
  Send,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest, formatPKR } from './api.ts';
import { ActionModal, ModalKind } from './components/ActionModal.tsx';
import { AdminPortalView } from './components/AdminPortalView.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AutomationView } from './components/AutomationView.tsx';
import { BrandLoaderOverlay } from './components/BrandLoaderOverlay.tsx';
import { BrandLogoMark } from './components/BrandLogoMark.tsx';
import { CardsView } from './components/CardsView.tsx';
import { ChatbotSidebar } from './components/ChatbotSidebar.tsx';
import { ComingSoonSection, ComingSoonView } from './components/ComingSoonView.tsx';
import { ContactSupportView } from './components/ContactSupportView.tsx';
import { DatabaseSetupGate } from './components/DatabaseSetupGate.tsx';
import { DelegatePortalView } from './components/DelegatePortalView.tsx';
import { EnvelopesView } from './components/EnvelopesView.tsx';
import { InvoicingView } from './components/InvoicingView.tsx';
import { OverviewDashboard } from './components/OverviewDashboard.tsx';
import { PaymentView } from './components/PaymentView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SubAccountsView } from './components/SubAccountsView.tsx';
import { TransactionsView } from './components/TransactionsView.tsx';
import {
  DashboardData,
  DashboardPeriod,
  DbStatus,
  HealthResponse,
  PaginatedTransactionsResponse,
  TransactionItem,
  UserProfile,
} from './types.ts';

type ActivePage =
  | 'dashboard'
  | 'subaccounts'
  | 'envelopes'
  | 'cards'
  | 'transactions'
  | 'payment'
  | 'automation'
  | 'invoicing'
  | 'trading'
  | 'reports'
  | 'contact'
  | 'profile';

const COMING_SOON_PAGES: Set<ActivePage> = new Set(['trading']);

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PW';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default function App() {
  const [dbStatus, setDbStatus] = useState<DbStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);

  // Session token & user profile held strictly in React memory (never localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);

  const [activePage, setActivePage] = useState<ActivePage>('dashboard');
  const [desktopNavOpen, setDesktopNavOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [dashboardPeriod, setDashboardPeriod] = useState<DashboardPeriod>('monthly');
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Centered brand logo processing overlay
  const [loaderState, setLoaderState] = useState<{ visible: boolean; message: string }>({
    visible: false,
    message: 'Processing...',
  });
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Top-bar live search & notification popover state
  const [topSearch, setTopSearch] = useState('');
  const [searchResults, setSearchResults] = useState<TransactionItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [txInitialSearch, setTxInitialSearch] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const notificationsRef = useRef<HTMLDivElement>(null);

  const [modal, setModal] = useState<ModalKind | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const handleProcessingChange = useCallback((active: boolean, label?: string) => {
    setLoaderState((prev) => ({
      visible: active,
      message: label || (active ? 'Processing...' : prev.message),
    }));
  }, []);

  const flashPageLoader = useCallback((label: string, onSwitch: () => void) => {
    if (navTimerRef.current) {
      clearTimeout(navTimerRef.current);
    }
    setLoaderState({ visible: true, message: label });
    onSwitch();
    navTimerRef.current = setTimeout(() => {
      setLoaderState((prev) => ({ ...prev, visible: false }));
      navTimerRef.current = null;
    }, 260);
  }, []);

  useEffect(() => {
    return () => {
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
    };
  }, []);

  const checkHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const res = await fetch('/api/health');
      const data = (await res.json()) as HealthResponse;
      setDbStatus(data.db);
    } catch {
      setDbStatus({
        connected: false,
        uriTarget: 'MongoDB Atlas (MONGODB_URI)',
        dbName: 'pocketwise_lite',
        schemaInitialized: false,
        supportsTransactions: false,
        topologyType: 'unknown',
        error: 'Cannot reach Express backend server.',
      });
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const retryConnection = useCallback(async () => {
    try {
      const res = await fetch('/api/health/reconnect', { method: 'POST' });
      const data = (await res.json()) as HealthResponse;
      setDbStatus(data.db);
    } catch {
      await checkHealth();
    }
  }, [checkHealth]);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 4500);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const loadDashboard = useCallback(async () => {
    if (!token || user?.role !== 'user') return;
    setDashboardLoading(true);
    try {
      const [dashRes, meRes] = await Promise.all([
        apiRequest<DashboardData>(`/api/dashboard?period=${dashboardPeriod}`, { token }),
        apiRequest<{ user: UserProfile }>('/api/auth/me', { token }),
      ]);
      setDashboard(dashRes);
      setUser(meRes.user);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to refresh dashboard.');
    } finally {
      setDashboardLoading(false);
    }
  }, [token, user?.role, dashboardPeriod, showToast]);

  useEffect(() => {
    if (token && user?.role === 'user') {
      void loadDashboard();
    }
  }, [token, user?.role, refreshSignal, dashboardPeriod, loadDashboard]);

  // Debounced live transaction search in top navbar (customers only)
  useEffect(() => {
    if (!token || user?.role !== 'user') return;
    const q = topSearch.trim();
    if (!q) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ page: '1', limit: '6', search: q });
        const res = await apiRequest<PaginatedTransactionsResponse>(
          `/api/transactions?${params.toString()}`,
          { token }
        );
        if (!cancelled) {
          setSearchResults(res.items);
        }
      } catch {
        if (!cancelled) {
          setSearchResults([]);
        }
      } finally {
        if (!cancelled) {
          setSearchLoading(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [topSearch, token, user?.role, refreshSignal]);

  // Dismiss search and notification popovers on outside click / Escape
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
      if (
        notificationsRef.current &&
        !notificationsRef.current.contains(e.target as Node)
      ) {
        setNotificationsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotificationsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const triggerRefresh = useCallback(() => {
    setRefreshSignal((s) => s + 1);
  }, []);

  const handleAuthenticated = (nextToken: string, nextUser: UserProfile) => {
    flashPageLoader(
      nextUser.role === 'admin' ? 'Opening admin console...' : 'Loading your workspace...',
      () => {
        setToken(nextToken);
        setUser(nextUser);
        setActivePage('dashboard');
      }
    );
  };

  const handleSignOut = () => {
    flashPageLoader('Signing out safely...', () => {
      setToken(null);
      setUser(null);
      setDashboard(null);
      setTopSearch('');
      setTxInitialSearch('');
      setActivePage('dashboard');
      setToastMessage(null);
    });
  };

  const pageTitles: Record<ActivePage, string> = {
    dashboard: 'Dashboard',
    subaccounts: 'Sub-accounts',
    envelopes: 'Envelopes',
    cards: 'Cards',
    transactions: 'Transactions',
    payment: 'Payment',
    automation: 'Automation',
    invoicing: 'Invoicing',
    trading: 'Trading',
    reports: 'Reports',
    contact: 'Contact & Support',
    profile: 'Customer Profile',
  };

  const navigateToPage = (page: ActivePage, resetSearch = false) => {
    if (resetSearch) {
      setTxInitialSearch('');
    }
    if (page === activePage) return;
    flashPageLoader(`Opening ${pageTitles[page]}...`, () => {
      setActivePage(page);
    });
  };

  const openTransactionsWithSearch = (query: string) => {
    setTxInitialSearch(query.trim());
    setSearchOpen(false);
    setNotificationsOpen(false);
    if (activePage !== 'transactions') {
      flashPageLoader('Searching ledger...', () => setActivePage('transactions'));
    }
  };

  // Ledger mutation handlers with centered brand loader
  const handleCreateAccount = async (name: string) => {
    handleProcessingChange(true, 'Creating virtual envelope...');
    try {
      await apiRequest('/api/accounts', { method: 'POST', token, body: { name } });
      triggerRefresh();
      showToast(`Virtual envelope "${name}" created.`);
    } finally {
      handleProcessingChange(false);
    }
  };

  const handleDeleteAccount = async (accountId: string) => {
    handleProcessingChange(true, 'Closing virtual envelope...');
    try {
      const res = await apiRequest<{ deletedName: string; reclaimedAmount: number }>(
        `/api/accounts/${accountId}`,
        { method: 'DELETE', token }
      );
      triggerRefresh();
      showToast(
        res.reclaimedAmount > 0
          ? `Removed "${res.deletedName}" and returned PKR ${res.reclaimedAmount.toLocaleString('en-US')} to Unallocated Balance.`
          : `Removed virtual envelope "${res.deletedName}".`
      );
    } finally {
      handleProcessingChange(false);
    }
  };

  const handleRecordIncome = async (
    amount: number,
    description: string,
    senderAccountNumber?: string
  ) => {
    handleProcessingChange(true, 'Recording income...');
    try {
      const res = await apiRequest<{
        routedTo?: { targetKind: 'sub_account' | 'envelope'; targetName: string } | null;
      }>('/api/ledger/income', {
        method: 'POST',
        token,
        body: { amount, description, senderAccountNumber },
      });
      triggerRefresh();
      showToast(
        res.routedTo
          ? `Recorded PKR ${amount.toLocaleString('en-US')} — auto-routed to "${res.routedTo.targetName}".`
          : `Recorded income of PKR ${amount.toLocaleString('en-US')}.`
      );
    } finally {
      handleProcessingChange(false);
    }
  };

  const handleAllocate = async (accountId: string, amount: number, description: string) => {
    handleProcessingChange(true, 'Allocating funds...');
    try {
      await apiRequest('/api/ledger/allocate', {
        method: 'POST',
        token,
        body: { accountId, amount, description },
      });
      triggerRefresh();
      showToast(`Allocated PKR ${amount.toLocaleString('en-US')} to virtual envelope.`);
    } finally {
      handleProcessingChange(false);
    }
  };

  const handleTransfer = async (
    fromAccountId: string,
    toAccountId: string,
    amount: number,
    description: string
  ) => {
    handleProcessingChange(true, 'Processing envelope transfer...');
    try {
      await apiRequest('/api/ledger/transfer', {
        method: 'POST',
        token,
        body: { fromAccountId, toAccountId, amount, description },
      });
      triggerRefresh();
      showToast(
        toAccountId === 'unallocated'
          ? `Returned PKR ${amount.toLocaleString('en-US')} to Unallocated Balance.`
          : `Transferred PKR ${amount.toLocaleString('en-US')} between virtual envelopes.`
      );
    } finally {
      handleProcessingChange(false);
    }
  };

  const handleRecordExpense = async (accountId: string, amount: number, description: string) => {
    handleProcessingChange(true, 'Recording spending...');
    try {
      await apiRequest('/api/ledger/expense', {
        method: 'POST',
        token,
        body: { accountId, amount, description },
      });
      triggerRefresh();
      showToast(`Recorded expense of PKR ${amount.toLocaleString('en-US')}.`);
    } finally {
      handleProcessingChange(false);
    }
  };

  if (healthLoading && !dbStatus) {
    return (
      <div className="min-h-screen bg-[#0B0F14] flex flex-col items-center justify-center gap-3 text-sm text-slate-400">
        <BrandLogoMark size="lg" />
        <span>Connecting to PocketWise Lite...</span>
      </div>
    );
  }

  if (dbStatus && !dbStatus.connected) {
    return <DatabaseSetupGate dbStatus={dbStatus} onRetry={retryConnection} />;
  }

  if (!token || !user) {
    return (
      <MotionConfig reducedMotion="user">
        <AuthScreen
          onAuthenticated={handleAuthenticated}
          onProcessingChange={handleProcessingChange}
        />
        <BrandLoaderOverlay visible={loaderState.visible} message={loaderState.message} />
      </MotionConfig>
    );
  }

  // Strictly isolated Standalone Admin Workspace — zero customer account/sub-account UI
  if (user.role === 'admin') {
    return (
      <MotionConfig reducedMotion="user">
        <AdminPortalView
          token={token}
          user={user}
          onSignOut={handleSignOut}
          onToast={showToast}
          onProcessingChange={handleProcessingChange}
        />
        <AnimatePresence>
          {toastMessage && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.16 }}
              role="status"
              className="fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 bg-emerald-950/90 border border-emerald-500/40 text-emerald-200 text-sm rounded-xl shadow-2xl flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="truncate">{toastMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                aria-label="Dismiss notification"
                className="p-1 text-emerald-300 hover:text-emerald-100 rounded cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        <BrandLoaderOverlay visible={loaderState.visible} message={loaderState.message} />
      </MotionConfig>
    );
  }

  if (user.role === 'delegate') {
    return (
      <MotionConfig reducedMotion="user">
        <DelegatePortalView token={token} user={user} onSignOut={handleSignOut} />
        <BrandLoaderOverlay visible={loaderState.visible} message={loaderState.message} />
      </MotionConfig>
    );
  }

  const navItems: Array<{ id: ActivePage; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'subaccounts', label: 'Sub-accounts', icon: Layers },
    { id: 'envelopes', label: 'Envelopes', icon: Wallet },
    { id: 'cards', label: 'Cards', icon: CreditCard },
    { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
    { id: 'payment', label: 'Payment', icon: Send },
    { id: 'automation', label: 'Automation', icon: Repeat },
    { id: 'invoicing', label: 'Invoicing', icon: FileText },
    { id: 'trading', label: 'Trading', icon: TrendingUp },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'contact', label: 'Contact', icon: LifeBuoy },
  ];

  const tierLabel = user.membershipTier;
  const latestActivity = dashboard?.recentTransactions.slice(0, 5) || [];

  const renderSidebarNav = (closeMobile?: () => void) => (
    <>
      <div className="px-3 py-4 flex-1 overflow-y-auto">
        <div className="px-3 mb-2 text-xs font-medium text-slate-500">Navigation</div>
        <nav className="space-y-0.5" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  navigateToPage(item.id, item.id === 'transactions');
                  closeMobile?.();
                }}
                className={`relative w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-emerald-500/12 text-slate-100'
                    : 'text-slate-400 hover:bg-[#18212C] hover:text-slate-100'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-emerald-400"
                  />
                )}
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : 'text-slate-500'}`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Customer Footer: Profile & Sign Out only (zero admin items on customer side) */}
      <div className="p-3 border-t border-[#222C38] space-y-2">
        <div className="flex items-center gap-2.5 px-2 py-1">
          <div
            aria-hidden="true"
            className="w-8 h-8 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 font-display text-xs font-semibold flex items-center justify-center shrink-0"
          >
            {getInitials(user.name)}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-100 truncate">{user.name}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {user.email} · {tierLabel}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            navigateToPage('profile');
            closeMobile?.();
          }}
          className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
            activePage === 'profile'
              ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
              : 'bg-[#0F141B] border-[#263240] text-slate-300 hover:bg-[#18212C] hover:text-slate-100'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Profile &amp; Tier</span>
        </button>

        <button
          type="button"
          onClick={handleSignOut}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-400 hover:bg-[#18212C] hover:text-slate-100 rounded-lg border border-[#222C38] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>Sign Out</span>
        </button>
      </div>
    </>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex">
        {/* Desktop Left Navigation Sidebar */}
        <motion.aside
          initial={false}
          animate={{ width: desktopNavOpen ? 240 : 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          aria-hidden={!desktopNavOpen}
          inert={!desktopNavOpen}
          className="hidden lg:flex lg:flex-col lg:shrink-0 min-w-0 overflow-hidden bg-[#131A22] border-r border-[#222C38] sticky top-0 h-screen"
        >
          <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#222C38] shrink-0">
            <BrandLogoMark />
            <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap">
              PocketWise Lite
            </span>
          </div>
          {renderSidebarNav()}
        </motion.aside>

        {/* Mobile Navigation Drawer */}
        <AnimatePresence>
          {mobileNavOpen && (
            <div className="fixed inset-0 z-40 lg:hidden flex">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                className="fixed inset-0 bg-black/60"
                onClick={() => setMobileNavOpen(false)}
              />
              <motion.aside
                initial={{ x: -260 }}
                animate={{ x: 0 }}
                exit={{ x: -260 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="relative w-64 max-w-full bg-[#131A22] border-r border-[#222C38] flex flex-col z-50 h-full"
              >
                <div className="h-16 px-5 flex items-center justify-between border-b border-[#222C38] shrink-0">
                  <div className="flex items-center gap-2.5">
                    <BrandLogoMark />
                    <span className="text-base font-bold text-slate-100">PocketWise Lite</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    aria-label="Close menu"
                    className="p-1.5 text-slate-400 hover:text-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {renderSidebarNav(() => setMobileNavOpen(false))}
              </motion.aside>
            </div>
          )}
        </AnimatePresence>

        {/* Center Main Content Shell */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="sticky top-0 z-20 h-16 bg-[#0B0F14]/92 backdrop-blur-sm border-b border-[#222C38] px-4 sm:px-8 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation"
                className="lg:hidden p-2 text-slate-300 hover:text-slate-100 rounded-lg border border-[#263240] bg-[#131A22] cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setDesktopNavOpen((open) => !open)}
                aria-label={desktopNavOpen ? 'Hide sidebar' : 'Show sidebar'}
                aria-expanded={desktopNavOpen}
                className="hidden lg:inline-flex p-2 text-slate-300 hover:text-slate-100 rounded-lg border border-[#263240] bg-[#131A22] cursor-pointer shrink-0"
              >
                {desktopNavOpen ? (
                  <PanelLeftClose className="w-4 h-4" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4" />
                )}
              </button>
              <h1 className="text-lg font-semibold text-slate-100 truncate">
                {pageTitles[activePage]}
              </h1>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              {/* Live Transaction Search Bar */}
              <div className="relative hidden md:block w-52 xl:w-64" ref={searchContainerRef}>
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={topSearch}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setTopSearch(e.target.value);
                    setSearchOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && topSearch.trim()) {
                      openTransactionsWithSearch(topSearch);
                    }
                  }}
                  placeholder="Type to search..."
                  aria-label="Search transactions"
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#131A22] border border-[#222C38] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                {topSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setTopSearch('');
                      setSearchResults([]);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1.5 p-0.5 text-slate-500 hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {searchOpen && topSearch.trim().length > 0 && (
                  <div className="absolute right-0 mt-2 w-80 bg-[#131A22] border border-[#263240] rounded-xl shadow-2xl overflow-hidden z-40">
                    <div className="px-3.5 py-2 border-b border-[#222C38] flex items-center justify-between text-xs text-slate-400">
                      <span>Matching transactions</span>
                      <button
                        type="button"
                        onClick={() => openTransactionsWithSearch(topSearch)}
                        className="text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer"
                      >
                        View all &rarr;
                      </button>
                    </div>
                    {searchLoading ? (
                      <div className="p-4 text-xs text-slate-400">Searching ledger...</div>
                    ) : searchResults.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400">
                        No transactions matching &ldquo;{topSearch.trim()}&rdquo;.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#1C2530] max-h-72 overflow-y-auto">
                        {searchResults.map((tx) => (
                          <button
                            key={tx.id}
                            type="button"
                            onClick={() => openTransactionsWithSearch(topSearch)}
                            className="w-full text-left px-3.5 py-2.5 hover:bg-[#18212C] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-slate-100 truncate">
                                {tx.description || tx.categoryName}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate font-mono tabular-nums">
                                {tx.categoryName} · {new Date(tx.createdAt).toLocaleDateString()}
                              </div>
                            </div>
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                                tx.type === 'income' || tx.type === 'reclaim'
                                  ? 'text-emerald-400'
                                  : tx.type === 'expense'
                                    ? 'text-red-400'
                                    : 'text-slate-200'
                              }`}
                            >
                              {tx.type === 'income' || tx.type === 'reclaim'
                                ? '+'
                                : tx.type === 'expense'
                                  ? '-'
                                  : ''}
                              {formatPKR(tx.amount)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Recent Activity Notification Bell Popover */}
              <div className="relative" ref={notificationsRef}>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-label="Recent ledger notifications"
                  aria-expanded={notificationsOpen}
                  className="relative p-2 bg-[#131A22] border border-[#222C38] hover:border-[#324052] hover:bg-[#18212C] text-slate-300 hover:text-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <Bell className="w-4 h-4" />
                  {latestActivity.length > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400"
                    />
                  )}
                </button>

                {notificationsOpen && (
                  <div className="absolute right-0 mt-2 w-80 bg-[#131A22] border border-[#263240] rounded-xl shadow-2xl overflow-hidden z-40">
                    <div className="px-4 py-2.5 border-b border-[#222C38] flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-100">Recent Activity</span>
                      <button
                        type="button"
                        onClick={() => {
                          setNotificationsOpen(false);
                          navigateToPage('transactions', true);
                        }}
                        className="text-xs text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer"
                      >
                        Full ledger &rarr;
                      </button>
                    </div>
                    {latestActivity.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400">
                        No recent ledger activity yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#1C2530] max-h-72 overflow-y-auto">
                        {latestActivity.map((tx) => (
                          <div
                            key={tx.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {tx.type === 'income' || tx.type === 'reclaim' ? (
                                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : tx.type === 'expense' ? (
                                <ArrowUpRight className="w-3.5 h-3.5 text-red-400 shrink-0" />
                              ) : (
                                <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-slate-100 truncate">
                                  {tx.description || tx.categoryName}
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                                  {new Date(tx.createdAt).toLocaleString()}
                                </div>
                              </div>
                            </div>
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                                tx.type === 'income' || tx.type === 'reclaim'
                                  ? 'text-emerald-400'
                                  : tx.type === 'expense'
                                    ? 'text-red-400'
                                    : 'text-slate-200'
                              }`}
                            >
                              {tx.type === 'income' || tx.type === 'reclaim'
                                ? '+'
                                : tx.type === 'expense'
                                  ? '-'
                                  : ''}
                              {formatPKR(tx.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Advisor Toggle Button */}
              <button
                type="button"
                onClick={() => setChatOpen((prev) => !prev)}
                aria-pressed={chatOpen}
                aria-label={chatOpen ? 'Close Budget Advisor' : 'Open Budget Advisor'}
                title="Budget Advisor"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  chatOpen
                    ? 'bg-[#18212C] border-emerald-500/40 text-emerald-300'
                    : 'bg-[#131A22] border-[#263240] text-slate-300 hover:text-slate-100 hover:bg-[#18212C]'
                }`}
              >
                <Bot className="w-3.5 h-3.5" />
              </button>

              {/* Record Income Primary CTA Button */}
              <button
                type="button"
                onClick={() => setModal({ kind: 'income' })}
                aria-label="Record income"
                title="Record income"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>

              {/* Profile Avatar Button */}
              <button
                type="button"
                onClick={() => navigateToPage('profile')}
                title={`${user.name} (${tierLabel}) — Open Profile`}
                aria-label="Open customer profile"
                className="w-8 h-8 rounded-lg bg-emerald-500/12 border border-emerald-500/30 hover:border-emerald-400 text-emerald-300 font-display text-xs font-semibold flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                {getInitials(user.name)}
              </button>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto">
            <AnimatePresence>
              {toastMessage && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  role="status"
                  className="mb-6 px-4 py-3 bg-emerald-950/60 border border-emerald-500/35 text-emerald-200 text-sm rounded-xl flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="truncate">{toastMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setToastMessage(null)}
                    aria-label="Dismiss notification"
                    className="p-1 text-emerald-300 hover:text-emerald-100 rounded cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {activePage === 'dashboard' && (
              <OverviewDashboard
                data={dashboard}
                loading={dashboardLoading}
                period={dashboardPeriod}
                onPeriodChange={setDashboardPeriod}
                onOpenModal={setModal}
                onViewAllTransactions={() => navigateToPage('transactions', true)}
                onManageEnvelopes={() => navigateToPage('envelopes')}
              />
            )}

            {activePage === 'subaccounts' && (
              <SubAccountsView
                token={token}
                unallocatedBalance={dashboard?.balances.unallocatedBalance || 0}
                onDataMutated={triggerRefresh}
                onToast={showToast}
                onGoProfile={() => navigateToPage('profile')}
                onGoCards={() => navigateToPage('cards')}
              />
            )}

            {activePage === 'envelopes' && (
              <EnvelopesView
                data={dashboard}
                loading={dashboardLoading}
                onOpenModal={setModal}
              />
            )}

            {activePage === 'cards' && (
              <CardsView token={token} userName={user.name} onToast={showToast} />
            )}

            {activePage === 'payment' && (
              <PaymentView
                token={token}
                unallocatedBalance={dashboard?.balances.unallocatedBalance || 0}
                envelopes={dashboard?.accounts || []}
                onDataMutated={triggerRefresh}
                onToast={showToast}
                onProcessingChange={handleProcessingChange}
              />
            )}

            {activePage === 'automation' && (
              <AutomationView
                token={token}
                envelopes={dashboard?.accounts || []}
                onDataMutated={triggerRefresh}
                onToast={showToast}
                onProcessingChange={handleProcessingChange}
              />
            )}

            {activePage === 'invoicing' && (
              <InvoicingView
                token={token}
                unallocatedBalance={dashboard?.balances.unallocatedBalance || 0}
                envelopes={dashboard?.accounts || []}
                onDataMutated={triggerRefresh}
                onToast={showToast}
                onProcessingChange={handleProcessingChange}
              />
            )}

            {activePage === 'profile' && (
              <ProfileView
                token={token}
                onUserProfileLoaded={(loaded) => setUser(loaded)}
                onToast={showToast}
              />
            )}

            {activePage === 'contact' && (
              <ContactSupportView
                token={token}
                onToast={showToast}
                onProcessingChange={handleProcessingChange}
              />
            )}

            {COMING_SOON_PAGES.has(activePage) && (
              <ComingSoonView
                section={activePage as ComingSoonSection}
                onGoDashboard={() => navigateToPage('dashboard')}
                onGoEnvelopes={() => navigateToPage('envelopes')}
              />
            )}

            {activePage === 'transactions' && (
              <TransactionsView
                token={token}
                accounts={dashboard?.accounts || []}
                refreshSignal={refreshSignal}
                initialSearch={txInitialSearch}
              />
            )}

            {activePage === 'reports' && (
              <ReportsView token={token} refreshSignal={refreshSignal} />
            )}
          </main>
        </div>

        {/* Right Docked Budget Advisor Chatbot Sidebar */}
        <ChatbotSidebar
          token={token}
          open={chatOpen}
          onClose={() => setChatOpen(false)}
        />

        <AnimatePresence>
          {modal && (
            <ActionModal
              modal={modal}
              accounts={dashboard?.accounts || []}
              unallocatedBalance={dashboard?.balances.unallocatedBalance || 0}
              onClose={() => setModal(null)}
              onCreateAccount={handleCreateAccount}
              onRecordIncome={handleRecordIncome}
              onAllocate={handleAllocate}
              onTransfer={handleTransfer}
              onRecordExpense={handleRecordExpense}
              onDeleteAccount={handleDeleteAccount}
            />
          )}
        </AnimatePresence>

        <BrandLoaderOverlay visible={loaderState.visible} message={loaderState.message} />
      </div>
    </MotionConfig>
  );
}
