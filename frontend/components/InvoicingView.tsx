import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileText,
  Plus,
  Printer,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import {
  AccountLookupResult,
  InvoiceItem,
  InvoiceStatus,
  SubAccountItem,
  VirtualAccount,
} from '../types.ts';

interface InvoicingViewProps {
  token: string;
  unallocatedBalance: number;
  envelopes: VirtualAccount[];
  onDataMutated: () => void;
  onToast: (msg: string) => void;
  onProcessingChange?: (active: boolean, label?: string) => void;
}

interface DraftLineRow {
  description: string;
  quantity: string;
  unitPricePKR: string;
}

function statusColor(status: InvoiceStatus): string {
  if (status === 'paid') return 'text-emerald-400';
  if (status === 'overdue') return 'text-red-400';
  if (status === 'sent') return 'text-amber-300';
  if (status === 'cancelled') return 'text-slate-500';
  return 'text-slate-300';
}

export function InvoicingView({
  token,
  unallocatedBalance,
  envelopes,
  onDataMutated,
  onToast,
  onProcessingChange,
}: InvoicingViewProps) {
  const [tab, setTab] = useState<'issued' | 'received'>('issued');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [issued, setIssued] = useState<InvoiceItem[]>([]);
  const [received, setReceived] = useState<InvoiceItem[]>([]);
  const [subAccounts, setSubAccounts] = useState<SubAccountItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create invoice form state
  const [composerOpen, setComposerOpen] = useState(false);
  const [recipientName, setRecipientName] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [recipientAccountNumber, setRecipientAccountNumber] = useState('');
  const [lookupResult, setLookupResult] = useState<AccountLookupResult | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date(Date.now() + 7 * 86400_000);
    return d.toISOString().slice(0, 10);
  });
  const [note, setNote] = useState('');
  const [items, setItems] = useState<DraftLineRow[]>([
    { description: '', quantity: '1', unitPricePKR: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);

  // Preview & Pay modal state
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceItem | null>(null);
  const [payingInvoice, setPayingInvoice] = useState<InvoiceItem | null>(null);
  const [paySourceType, setPaySourceType] = useState<'main' | 'sub_account' | 'envelope'>('main');
  const [paySourceId, setPaySourceId] = useState('');
  const [payingBusy, setPayingBusy] = useState(false);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [invRes, subRes] = await Promise.all([
        apiRequest<{ issued: InvoiceItem[]; received: InvoiceItem[] }>('/api/invoices', { token }),
        apiRequest<{ subAccounts: SubAccountItem[] }>('/api/sub-accounts', { token }),
      ]);
      setIssued(invRes.issued);
      setReceived(invRes.received);
      setSubAccounts(subRes.subAccounts.filter((s) => s.status === 'active'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  useEffect(() => {
    const cleaned = recipientAccountNumber.replace(/\s+/g, '').trim();
    if (!/^\d{14}$|^\d{16}$/.test(cleaned)) {
      setLookupResult(null);
      setLookupError(null);
      return;
    }
    let cancelled = false;
    apiRequest<AccountLookupResult>(`/api/accounts/lookup?number=${encodeURIComponent(cleaned)}`, {
      token,
    })
      .then((res) => {
        if (!cancelled) {
          setLookupResult(res);
          setLookupError(null);
          if (!recipientName.trim()) {
            setRecipientName(res.recipientName);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLookupResult(null);
          setLookupError(err instanceof Error ? err.message : 'Account not found.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [recipientAccountNumber, token, recipientName]);

  const draftTotal = items.reduce((sum, row) => {
    const qty = /^\d+$/.test(row.quantity.trim()) ? Number(row.quantity.trim()) : 0;
    const price = /^\d+$/.test(row.unitPricePKR.trim()) ? Number(row.unitPricePKR.trim()) : 0;
    return sum + qty * price;
  }, 0);

  const handleCreateInvoice = async (e: FormEvent, sendNow: boolean) => {
    e.preventDefault();
    setError(null);
    const formattedItems = items.map((row) => ({
      description: row.description.trim(),
      quantity: Number(row.quantity.trim()),
      unitPricePKR: Number(row.unitPricePKR.trim()),
    }));

    setSubmitting(true);
    onProcessingChange?.(true, sendNow ? 'Sending invoice...' : 'Saving draft invoice...');
    try {
      await apiRequest('/api/invoices', {
        method: 'POST',
        token,
        body: {
          recipientName: recipientName.trim(),
          recipientEmail: recipientEmail.trim() || undefined,
          recipientAccountNumber: recipientAccountNumber.replace(/\s+/g, '').trim() || undefined,
          dueDate,
          note: note.trim(),
          items: formattedItems,
          sendNow,
        },
      });
      setComposerOpen(false);
      setRecipientName('');
      setRecipientEmail('');
      setRecipientAccountNumber('');
      setNote('');
      setItems([{ description: '', quantity: '1', unitPricePKR: '' }]);
      onToast(sendNow ? 'Invoice created and sent.' : 'Draft invoice saved.');
      await loadInvoices();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save invoice.');
    } finally {
      setSubmitting(false);
      onProcessingChange?.(false);
    }
  };

  const handleInvoiceAction = async (
    id: string,
    action: 'send' | 'cancel' | 'mark-paid',
    label: string
  ) => {
    setError(null);
    onProcessingChange?.(true, label);
    try {
      await apiRequest(`/api/invoices/${id}/${action}`, { method: 'POST', token });
      onToast(
        action === 'send'
          ? 'Invoice sent to recipient.'
          : action === 'cancel'
            ? 'Invoice cancelled.'
            : 'Invoice marked as settled externally.'
      );
      await loadInvoices();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invoice update failed.');
    } finally {
      onProcessingChange?.(false);
    }
  };

  const handlePayInvoice = async (e: FormEvent) => {
    e.preventDefault();
    if (!payingInvoice) return;
    setError(null);
    setPayingBusy(true);
    onProcessingChange?.(true, `Paying ${payingInvoice.invoiceNumber}...`);
    try {
      await apiRequest(`/api/invoices/${payingInvoice.id}/pay`, {
        method: 'POST',
        token,
        body: {
          sourceType: paySourceType,
          sourceId: paySourceType === 'main' ? undefined : paySourceId,
        },
      });
      onToast(`Paid invoice ${payingInvoice.invoiceNumber} (${formatPKR(payingInvoice.totalAmount)}).`);
      setPayingInvoice(null);
      await loadInvoices();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invoice settlement failed.');
    } finally {
      setPayingBusy(false);
      onProcessingChange?.(false);
    }
  };

  const issuedPaidTotal = issued
    .filter((i) => i.status === 'paid')
    .reduce((s, i) => s + i.totalAmount, 0);
  const issuedPendingTotal = issued
    .filter((i) => i.status === 'sent' || i.status === 'overdue')
    .reduce((s, i) => s + i.totalAmount, 0);
  const receivedPayableTotal = received
    .filter((i) => i.status === 'sent' || i.status === 'overdue')
    .reduce((s, i) => s + i.totalAmount, 0);

  const visibleList = (tab === 'issued' ? issued : received).filter((inv) =>
    statusFilter === 'all' ? true : inv.status === statusFilter
  );

  const activePayBalance =
    paySourceType === 'main'
      ? unallocatedBalance
      : paySourceType === 'sub_account'
        ? subAccounts.find((s) => s.id === paySourceId)?.balance ?? 0
        : envelopes.find((e) => e.id === paySourceId)?.balance ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">PKR Invoicing &amp; Settlements</h2>
          <p className="text-sm text-slate-400">
            Create itemized PKR invoices, send to clients or PocketWise accounts, track due dates, and pay received bills directly.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setComposerOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>{composerOpen ? 'Close Composer' : 'New Invoice'}</span>
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
          <div className="text-xs font-medium text-slate-400">Collected (Issued Paid)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
            {formatPKR(issuedPaidTotal)}
          </div>
        </div>
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
          <div className="text-xs font-medium text-slate-400">Awaiting Settlement (Issued)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {formatPKR(issuedPendingTotal)}
          </div>
        </div>
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
          <div className="text-xs font-medium text-slate-400">Received Bills Due</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-300 tabular-nums">
            {formatPKR(receivedPayableTotal)}
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* New Invoice Composer */}
      {composerOpen && (
        <form
          onSubmit={(e) => void handleCreateInvoice(e, true)}
          className="bg-[#131A22] border border-[#263240] rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-[#222C38] pb-3">
            <h3 className="text-base font-semibold text-slate-100">Create PKR Invoice</h3>
            <span className="font-mono text-sm font-semibold text-emerald-400 tabular-nums">
              Total: {formatPKR(draftTotal)}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Recipient Name
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Bilal Traders"
                className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                PocketWise Account # (14 or 16 digits, optional)
              </label>
              <input
                type="text"
                maxLength={20}
                value={recipientAccountNumber}
                onChange={(e) => setRecipientAccountNumber(e.target.value)}
                placeholder="14-digit or 16-digit #"
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
              {lookupResult && (
                <div className="mt-1 text-[11px] text-emerald-400 font-mono">
                  Verified: {lookupResult.recipientName}
                  {lookupResult.subAccountName ? ` · ${lookupResult.subAccountName}` : ''}
                </div>
              )}
              {lookupError && <div className="mt-1 text-[11px] text-red-400">{lookupError}</div>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Recipient Email (Optional)
              </label>
              <input
                type="email"
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="billing@client.pk"
                className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Due Date</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">Line Items</span>
              <button
                type="button"
                onClick={() =>
                  setItems((prev) => [...prev, { description: '', quantity: '1', unitPricePKR: '' }])
                }
                className="text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                + Add Line Item
              </button>
            </div>
            <div className="space-y-2">
              {items.map((row, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <input
                    type="text"
                    required
                    maxLength={160}
                    value={row.description}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, description: e.target.value } : item
                        )
                      )
                    }
                    placeholder="Service or item description"
                    className="sm:col-span-6 px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                  />
                  <input
                    type="number"
                    required
                    min={1}
                    max={10000}
                    step={1}
                    value={row.quantity}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, quantity: e.target.value } : item
                        )
                      )
                    }
                    placeholder="Qty"
                    className="sm:col-span-2 px-3 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                  />
                  <input
                    type="number"
                    required
                    min={1}
                    step={1}
                    value={row.unitPricePKR}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, unitPricePKR: e.target.value } : item
                        )
                      )
                    }
                    placeholder="Unit PKR"
                    className="sm:col-span-3 px-3 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remove item"
                        className="p-2 text-slate-400 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Payment Note / Terms (Optional)
            </label>
            <input
              type="text"
              maxLength={400}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Thank you for your business — settle via PocketWise account transfer."
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={submitting || draftTotal <= 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Create &amp; Send Invoice
            </button>
            <button
              type="button"
              disabled={submitting || draftTotal <= 0}
              onClick={(e) => void handleCreateInvoice(e, false)}
              className="px-4 py-2 bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] disabled:opacity-50 text-slate-200 text-xs font-medium rounded-lg cursor-pointer"
            >
              Save as Draft
            </button>
          </div>
        </form>
      )}

      {/* Tabs & Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#131A22] border border-[#222C38] rounded-lg">
          <button
            type="button"
            onClick={() => setTab('issued')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              tab === 'issued' ? 'bg-[#1D2733] text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Issued Invoices ({issued.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('received')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              tab === 'received'
                ? 'bg-[#1D2733] text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Received &amp; Pay ({received.length})
          </button>
        </div>

        <select
          aria-label="Filter invoices by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 text-xs bg-[#131A22] border border-[#222C38] rounded-lg text-slate-200"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="sent">Sent</option>
          <option value="overdue">Overdue</option>
          <option value="paid">Paid</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {/* Invoices List */}
      <div className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-xs text-slate-400">Loading invoices...</div>
        ) : visibleList.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileText className="w-7 h-7 text-slate-500 mx-auto" />
            <p className="text-sm text-slate-400">
              {tab === 'issued'
                ? 'No issued invoices found yet. Create an invoice to bill clients in PKR.'
                : 'No incoming invoices addressed to your account or email yet.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                  <th className="py-2.5 px-4">Invoice #</th>
                  <th className="py-2.5 px-4">{tab === 'issued' ? 'Recipient' : 'From'}</th>
                  <th className="py-2.5 px-4">Due Date</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C2530] text-sm">
                {visibleList.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#18212C]/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-200 whitespace-nowrap">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-100">
                        {tab === 'issued' ? inv.recipientName : inv.issuerName}
                      </div>
                      <div className="text-xs font-mono text-slate-400">
                        {tab === 'issued'
                          ? inv.recipientAccountNumber || inv.recipientEmail || 'External client'
                          : inv.issuerAccountNumber}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(inv.dueDate).toLocaleDateString()}
                    </td>
                    <td className={`py-3 px-4 text-xs font-semibold capitalize whitespace-nowrap ${statusColor(inv.status)}`}>
                      {inv.status}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-100 tabular-nums whitespace-nowrap">
                      {formatPKR(inv.totalAmount)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(inv)}
                          className="p-1.5 bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] rounded-md text-slate-300 cursor-pointer"
                          title="Preview / Print Invoice"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>

                        {tab === 'issued' && inv.status === 'draft' && (
                          <button
                            type="button"
                            onClick={() => void handleInvoiceAction(inv.id, 'send', 'Sending invoice...')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-md cursor-pointer"
                          >
                            <Send className="w-3 h-3" />
                            Send
                          </button>
                        )}

                        {tab === 'issued' && (inv.status === 'sent' || inv.status === 'overdue') && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleInvoiceAction(inv.id, 'mark-paid', 'Marking invoice paid...')
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] text-emerald-400 text-xs font-medium rounded-md cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Mark Paid
                          </button>
                        )}

                        {tab === 'issued' && (inv.status === 'draft' || inv.status === 'sent') && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleInvoiceAction(inv.id, 'cancel', 'Cancelling invoice...')
                            }
                            className="p-1.5 bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] rounded-md text-slate-400 hover:text-red-400 cursor-pointer"
                            title="Cancel invoice"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {tab === 'received' && (inv.status === 'sent' || inv.status === 'overdue') && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayingInvoice(inv);
                              setPaySourceType('main');
                              setPaySourceId('');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-md cursor-pointer"
                          >
                            Pay Now
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Invoice Print / Detail Modal */}
      {previewInvoice && (
        <div className="fixed inset-0 z-40 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#131A22] border border-[#263240] rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#222C38] pb-3">
              <div>
                <div className="font-mono text-xs text-emerald-400">{previewInvoice.invoiceNumber}</div>
                <h3 className="text-lg font-semibold text-slate-100">Invoice Summary</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#18212C] border border-[#263240] text-xs text-slate-200 rounded-md cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <div className="text-slate-400">From</div>
                <div className="font-semibold text-slate-100 mt-0.5">{previewInvoice.issuerName}</div>
                <div className="font-mono text-slate-400">{previewInvoice.issuerAccountNumber}</div>
              </div>
              <div>
                <div className="text-slate-400">Billed To</div>
                <div className="font-semibold text-slate-100 mt-0.5">{previewInvoice.recipientName}</div>
                <div className="font-mono text-slate-400">
                  {previewInvoice.recipientAccountNumber || previewInvoice.recipientEmail || '—'}
                </div>
              </div>
            </div>

            <div className="border-t border-b border-[#222C38] py-3 space-y-2">
              {previewInvoice.items.map((item, i) => (
                <div key={i} className="flex items-center justify-between text-xs">
                  <span className="text-slate-200">
                    {item.description} × {item.quantity}
                  </span>
                  <span className="font-mono text-slate-100 tabular-nums">
                    {formatPKR(item.quantity * item.unitPricePKR)}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400">
                Status: <strong className={statusColor(previewInvoice.status)}>{previewInvoice.status.toUpperCase()}</strong>
                {previewInvoice.paidSourceLabel ? ` (${previewInvoice.paidSourceLabel})` : ''}
              </span>
              <span className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                {formatPKR(previewInvoice.totalAmount)}
              </span>
            </div>
            {previewInvoice.note && (
              <p className="text-xs text-slate-400 bg-[#0F141B] p-3 rounded-lg">{previewInvoice.note}</p>
            )}
          </div>
        </div>
      )}

      {/* Pay Received Invoice Modal */}
      {payingInvoice && (
        <div className="fixed inset-0 z-40 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handlePayInvoice}
            className="w-full max-w-md bg-[#131A22] border border-[#263240] rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#222C38] pb-3">
              <div>
                <div className="font-mono text-xs text-emerald-400">{payingInvoice.invoiceNumber}</div>
                <h3 className="text-base font-semibold text-slate-100">
                  Pay {payingInvoice.issuerName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPayingInvoice(null)}
                className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-[#0F141B] border border-[#222C38] rounded-lg flex items-center justify-between">
              <span className="text-xs text-slate-400">Invoice Total</span>
              <span className="font-mono text-lg font-semibold text-slate-100 tabular-nums">
                {formatPKR(payingInvoice.totalAmount)}
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Pay From</label>
              <select
                value={paySourceType}
                onChange={(e) => {
                  const next = e.target.value as 'main' | 'sub_account' | 'envelope';
                  setPaySourceType(next);
                  setPaySourceId(
                    next === 'sub_account'
                      ? subAccounts[0]?.id || ''
                      : next === 'envelope'
                        ? envelopes[0]?.id || ''
                        : ''
                  );
                }}
                className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              >
                <option value="main">Main Account ({formatPKR(unallocatedBalance)})</option>
                <option value="sub_account" disabled={subAccounts.length === 0}>
                  Sub-account ({subAccounts.length} active)
                </option>
                <option value="envelope" disabled={envelopes.length === 0}>
                  Envelope ({envelopes.length})
                </option>
              </select>
            </div>

            {paySourceType !== 'main' && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Select {paySourceType === 'sub_account' ? 'Sub-account' : 'Envelope'}
                </label>
                <select
                  value={paySourceId}
                  onChange={(e) => setPaySourceId(e.target.value)}
                  required
                  className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                >
                  {(paySourceType === 'sub_account' ? subAccounts : envelopes).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({formatPKR(item.balance)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-between text-xs pt-1">
              <span className="text-slate-400">Available in source</span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  activePayBalance < payingInvoice.totalAmount ? 'text-red-400' : 'text-emerald-400'
                }`}
              >
                {formatPKR(activePayBalance)}
              </span>
            </div>

            <button
              type="submit"
              disabled={payingBusy || activePayBalance < payingInvoice.totalAmount}
              className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg cursor-pointer"
            >
              {payingBusy ? 'Settling...' : `Confirm & Pay ${formatPKR(payingInvoice.totalAmount)}`}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
