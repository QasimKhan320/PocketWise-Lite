import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CreditCard,
  PauseCircle,
  PlayCircle,
  Plus,
  X,
} from 'lucide-react';
import { apiRequest } from '../api.ts';
import { CardItem, SubAccountItem } from '../types.ts';

interface CardsViewProps {
  token: string;
  userName: string;
  onToast: (msg: string) => void;
}

export function CardsView({ token, userName, onToast }: CardsViewProps) {
  const [cards, setCards] = useState<CardItem[]>([]);
  const [subAccounts, setSubAccounts] = useState<SubAccountItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [scopeChoice, setScopeChoice] = useState('main');
  const [cardholderName, setCardholderName] = useState(userName);
  const [brand, setBrand] = useState<'Visa' | 'Mastercard'>('Visa');
  const [issuing, setIssuing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [disableModalCard, setDisableModalCard] = useState<CardItem | null>(null);
  const [disableReason, setDisableReason] = useState('');
  const [submittingDisable, setSubmittingDisable] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cardsRes, subsRes] = await Promise.all([
        apiRequest<{ cards: CardItem[] }>('/api/cards', { token }),
        apiRequest<{ subAccounts: SubAccountItem[] }>('/api/sub-accounts', { token }),
      ]);
      setCards(cardsRes.cards);
      setSubAccounts(subsRes.subAccounts.filter((s) => s.status === 'active'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load cards.');
    } finally {
      setLoading(false);
    }
  }, [token, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleIssueCard = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setIssuing(true);
    try {
      const isMain = scopeChoice === 'main';
      await apiRequest('/api/cards', {
        method: 'POST',
        token,
        body: {
          scopeType: isMain ? 'main' : 'sub_account',
          subAccountId: isMain ? undefined : scopeChoice,
          cardholderName: cardholderName.trim() || userName,
          brand,
        },
      });
      onToast(`Issued new ${brand} virtual card.`);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to issue card.');
    } finally {
      setIssuing(false);
    }
  };

  const handleToggleFreeze = async (card: CardItem) => {
    try {
      const res = await apiRequest<{ status: string }>(`/api/cards/${card.id}/toggle-freeze`, {
        method: 'PATCH',
        token,
      });
      onToast(
        res.status === 'temporarily_disabled'
          ? `Temporarily disabled card ending in ${card.last4}.`
          : `Re-activated card ending in ${card.last4}.`
      );
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update card status.');
    }
  };

  const handlePermanentDisable = async (e: FormEvent) => {
    e.preventDefault();
    if (!disableModalCard) return;
    setSubmittingDisable(true);
    try {
      await apiRequest(`/api/cards/${disableModalCard.id}/request-permanent-disable`, {
        method: 'POST',
        token,
        body: {
          reason: disableReason.trim() || 'Customer requested permanent card cancellation',
        },
      });
      onToast(
        `Permanent cancellation requested for card ending in ${disableModalCard.last4}.`
      );
      setDisableModalCard(null);
      setDisableReason('');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to request permanent cancellation.');
    } finally {
      setSubmittingDisable(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Issue Card Form */}
      <form
        onSubmit={handleIssueCard}
        className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-emerald-400" />
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Issue &amp; Manage Cards</h2>
            <p className="text-sm text-slate-400">
              Request separate debit cards linked strictly to your Main Account or any active Sub-account (Envelopes do not support cards).
            </p>
          </div>
        </div>

        {formError && (
          <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
            {formError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
          <div>
            <label htmlFor="card-scope" className="block text-xs font-medium text-slate-300 mb-1.5">
              Linked Account
            </label>
            <select
              id="card-scope"
              value={scopeChoice}
              onChange={(e) => setScopeChoice(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            >
              <option value="main">Main Account</option>
              {subAccounts.map((s) => (
                <option key={s.id} value={s.id}>
                  Sub: {s.name} (••{s.subAccountNumber.slice(-4)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="card-holder" className="block text-xs font-medium text-slate-300 mb-1.5">
              Cardholder Name
            </label>
            <input
              id="card-holder"
              type="text"
              required
              maxLength={80}
              value={cardholderName}
              onChange={(e) => setCardholderName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="card-brand" className="block text-xs font-medium text-slate-300 mb-1.5">
              Card Network
            </label>
            <select
              id="card-brand"
              value={brand}
              onChange={(e) => setBrand(e.target.value as 'Visa' | 'Mastercard')}
              className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            >
              <option value="Visa">Visa</option>
              <option value="Mastercard">Mastercard</option>
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={issuing}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {issuing ? 'Issuing...' : 'Request Card'}
            </button>
          </div>
        </div>
      </form>

      {/* Cards Grid */}
      {loading && cards.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-52 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
          ))}
        </div>
      ) : cards.length === 0 ? (
        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-10 text-center space-y-2">
          <h3 className="text-base font-semibold text-slate-100">No cards issued yet</h3>
          <p className="text-sm text-slate-400">
            Request your first Main Account or Sub-account card above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {cards.map((card) => {
            const isActive = card.status === 'active';
            const isFrozen = card.status === 'temporarily_disabled';
            const isPending = card.status === 'pending_permanent_disable';
            const isClosed = card.status === 'permanently_disabled';

            return (
              <div
                key={card.id}
                className={`bg-[#131A22] border rounded-xl p-5 flex flex-col justify-between space-y-4 ${
                  isClosed ? 'border-[#1C2530] opacity-65' : 'border-[#222C38]'
                }`}
              >
                <div className="p-4 rounded-xl bg-gradient-to-br from-[#0F1722] to-[#0B0F14] border border-[#263240] space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-400">{card.brand}</span>
                    <span
                      className={`text-[11px] font-medium ${
                        isActive
                          ? 'text-emerald-400'
                          : isFrozen
                            ? 'text-amber-300'
                            : 'text-red-400'
                      }`}
                    >
                      {card.status.replace(/_/g, ' ')}
                    </span>
                  </div>

                  <div className="font-mono text-base font-semibold text-slate-100 tracking-widest tabular-nums">
                    {card.maskedNumber}
                  </div>

                  <div className="flex items-end justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500">Cardholder</div>
                      <div className="text-slate-200 font-medium truncate">{card.cardholderName}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-slate-500">Expires</div>
                      <div className="font-mono text-slate-200 tabular-nums">{card.expiry}</div>
                    </div>
                  </div>
                </div>

                <div className="text-xs text-slate-400 truncate">
                  Linked to: <span className="text-slate-200 font-medium">{card.accountLabel}</span>
                </div>

                {!isClosed && !isPending && (
                  <div className="pt-3 border-t border-[#1E2732] flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleFreeze(card)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#18212C] hover:bg-[#1E2936] border border-[#263240] text-slate-200 rounded-md whitespace-nowrap cursor-pointer"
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
                      onClick={() => {
                        setDisableModalCard(card);
                        setDisableReason('');
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#18212C] hover:bg-red-950/60 border border-[#263240] hover:border-red-500/40 text-red-300 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Perm Disable
                    </button>
                  </div>
                )}

                {isPending && (
                  <div className="pt-3 border-t border-[#1E2732] text-xs text-amber-300">
                    Permanent cancellation pending Administrator approval.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {disableModalCard && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDisableModalCard(null);
          }}
        >
          <form
            onSubmit={handlePermanentDisable}
            className="w-full max-w-md bg-[#131A22] border border-[#263240] rounded-xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#222C38]">
              <h3 className="text-base font-semibold text-slate-100">
                Request Permanent Card Cancellation
              </h3>
              <button
                type="button"
                onClick={() => setDisableModalCard(null)}
                className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300">
              Submit a request to permanently cancel <span className="font-mono text-slate-100">{disableModalCard.maskedNumber}</span>. An Administrator will approve this cancellation.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Reason</label>
              <input
                type="text"
                required
                maxLength={300}
                value={disableReason}
                onChange={(e) => setDisableReason(e.target.value)}
                placeholder="Lost card or no longer needed"
                className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>
            <div className="pt-3 border-t border-[#222C38] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDisableModalCard(null)}
                className="px-4 py-2 text-xs font-medium text-slate-300 bg-[#18212C] border border-[#263240] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingDisable}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white rounded-lg cursor-pointer"
              >
                {submittingDisable ? 'Submitting...' : 'Submit Request'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
