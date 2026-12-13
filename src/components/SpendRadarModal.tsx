import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Wallet,
  Download,
  AlertTriangle,
  ChevronRight,
  Loader2,
  Receipt,
  Calendar,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { api } from '../services/api';
import { lockBodyScroll } from '../utils/scrollLock';
import type { SpendRadarResponse } from '../types';

interface SpendRadarModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectScreenshot: (id: string) => void;
}

export const SpendRadarModal: React.FC<SpendRadarModalProps> = ({
  isOpen,
  onClose,
  onSelectScreenshot,
}) => {
  const [data, setData] = useState<SpendRadarResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeBucket, setActiveBucket] = useState<string>('All');

  useEffect(() => {
    if (!isOpen) return;
    return lockBodyScroll();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setError(null);
    api
      .getSpendRadar()
      .then((res) => setData(res))
      .catch((err: any) => setError(err?.message || 'Could not load Spend Radar'))
      .finally(() => setLoading(false));
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  const filteredTxns =
    data?.transactions.filter((tx) => activeBucket === 'All' || tx.bucket === activeBucket) || [];

  const maxMonthTotal =
    data?.monthly_totals.reduce((acc, m) => Math.max(acc, m.total), 0) || 1;

  const handleExportCsv = () => {
    if (!data || data.transactions.length === 0) return;
    const esc = (v: string | number | boolean | undefined) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Date', 'Merchant', 'Category', 'Currency', 'Amount', 'Reference', 'Duplicate Flag', 'Screenshot File'].map(esc).join(','),
      ...data.transactions.map((t) =>
        [
          new Date(t.dateStr).toLocaleDateString(),
          t.merchant,
          t.bucket,
          t.currency,
          t.amount.toFixed(2),
          t.utrRef || '',
          t.isPotentialDuplicate ? 'Potential Duplicate' : 'OK',
          t.originalFilename,
        ]
          .map(esc)
          .join(',')
      ),
    ].join('\n');

    const blob = new Blob([rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `recall-spend-radar-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col justify-end bg-black/60 backdrop-blur-xs sm:items-center sm:justify-center sm:p-4 touch-none overscroll-none">
      <div className="absolute inset-0" onClick={onClose} />

      <motion.div
        initial={{ y: '100%', opacity: 0.85 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: '100%', opacity: 0 }}
        transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="liquid-glass-container relative z-10 flex h-[92dvh] w-full flex-col rounded-t-[32px] sm:max-w-xl sm:h-[84vh] sm:rounded-[32px] shadow-2xl overflow-hidden touch-auto overscroll-contain"
      >
        <div className="flex w-full justify-center pt-3 pb-1 sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/70 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-700 shrink-0 shadow-2xs">
              <Wallet className="h-4.5 w-4.5 stroke-[2.3]" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm font-bold text-[#172B4D]">Spend & Receipt Radar</h3>
                <span className="liquid-filter-chip liquid-filter-chip-xs font-bold text-emerald-700">
                  PAID LEDGER
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                Auto-extracted totals from UPI slips, bills & orders
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {data && data.transactions.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                title="Export CSV"
                className="flex h-8 items-center gap-1 rounded-full liquid-glass-pill px-2.5 text-[11px] font-bold text-[#3478F6] cursor-pointer active:scale-95 transition-transform"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-full liquid-glass-pill text-slate-500 active:scale-90 transition-all cursor-pointer"
              aria-label="Close"
            >
              <X className="h-4 w-4 stroke-[2]" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 gap-2.5 text-slate-500 text-xs">
              <Loader2 className="h-7 w-7 animate-spin text-[#3478F6]" />
              <span className="font-semibold">Scanning receipts & payment slips...</span>
            </div>
          ) : error ? (
            <div className="rounded-[20px] bg-rose-50/90 border border-rose-200 p-4 text-xs text-rose-700 font-semibold">
              {error}
            </div>
          ) : !data || data.transactions.length === 0 ? (
            <div className="liquid-glass-card rounded-[24px] p-8 text-center space-y-2">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl liquid-icon-pod text-slate-400">
                <Receipt className="h-6 w-6" />
              </div>
              <h4 className="text-sm font-bold text-[#172B4D]">No Payment Slips Detected Yet</h4>
              <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                Upload UPI screenshots, food bills, flight tickets, or shopping invoices and Recall will chart your spend automatically.
              </p>
            </div>
          ) : (
            <>
              {/* Summary Tiles */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-[20px] bg-white/85 border border-white p-3 shadow-2xs">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                    Tracked Spend
                  </p>
                  <p className="mt-1 text-base font-black text-[#172B4D] font-mono truncate">
                    {data.primary_currency}
                    {data.total_spent.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </p>
                </div>

                <div className="rounded-[20px] bg-white/85 border border-white p-3 shadow-2xs">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                    Receipts
                  </p>
                  <p className="mt-1 text-base font-black text-[#3478F6] font-mono">
                    {data.transaction_count}
                  </p>
                </div>

                <div className="rounded-[20px] bg-white/85 border border-white p-3 shadow-2xs">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                    Dup Alerts
                  </p>
                  <p
                    className={`mt-1 text-base font-black font-mono ${
                      data.duplicate_alert_count > 0 ? 'text-amber-600' : 'text-emerald-600'
                    }`}
                  >
                    {data.duplicate_alert_count}
                  </p>
                </div>
              </div>

              {/* Monthly Trend Bars */}
              {data.monthly_totals.length > 0 && (
                <div className="rounded-[22px] bg-white/80 border border-white p-3.5 space-y-2.5 shadow-2xs">
                  <div className="flex items-center justify-between text-xs font-bold text-[#172B4D]">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-[#3478F6]" />
                      <span>Monthly Breakdown</span>
                    </span>
                    <span className="text-[10.5px] font-mono text-slate-400">
                      {data.primary_currency} primary
                    </span>
                  </div>
                  <div className="space-y-2">
                    {data.monthly_totals.map((m) => (
                      <div key={m.month} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span className="text-slate-700">{m.label}</span>
                          <span className="font-mono font-bold text-[#172B4D]">
                            {data.primary_currency}
                            {m.total.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ({m.count})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#3478F6] to-emerald-500 transition-all duration-300"
                            style={{ width: `${Math.max(6, Math.round((m.total / maxMonthTotal) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Category Filter Chips */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {['All', ...data.category_breakdown.map((b) => b.bucket)].map((bucket) => {
                  const active = activeBucket === bucket;
                  const meta = data.category_breakdown.find((b) => b.bucket === bucket);
                  return (
                    <button
                      key={bucket}
                      type="button"
                      onClick={() => setActiveBucket(bucket)}
                      className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold transition-all cursor-pointer ${
                        active
                          ? 'bg-[#3478F6] text-white shadow-xs'
                          : 'bg-white/80 text-slate-600 border border-white hover:bg-white'
                      }`}
                    >
                      {bucket}
                      {meta ? ` (${meta.percent}%)` : ''}
                    </button>
                  );
                })}
              </div>

              {/* Transactions */}
              <div className="space-y-2">
                {filteredTxns.map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => onSelectScreenshot(tx.screenshotId)}
                    className="w-full rounded-[18px] bg-white/85 hover:bg-white border border-white p-3 flex items-center justify-between gap-2.5 text-left shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-[#172B4D] truncate">{tx.merchant}</span>
                        {tx.isPotentialDuplicate && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-800 shrink-0">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            <span>Dup?</span>
                          </span>
                        )}
                      </div>
                      <p className="text-[10.5px] text-slate-500 font-medium truncate mt-0.5">
                        {tx.bucket} • {new Date(tx.dateStr).toLocaleDateString()}
                        {tx.utrRef ? ` • Ref ${tx.utrRef}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-sm font-black font-mono text-[#172B4D]">
                        {tx.currency}
                        {tx.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </span>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </div>,
    document.body
  );
};

