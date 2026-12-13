import React, { useEffect, useState } from 'react';
import { ShieldCheck, Flame, Clock, Lock, Download, ArrowLeft, AlertTriangle } from 'lucide-react';
import { api } from '../services/api';
import type { PublicSafeSharePayload } from '../types';
import { RecallEmblem } from './RecallEmblem';

interface SafeShareViewerProps {
  token: string;
}

const inFlightCache = new Map<string, Promise<PublicSafeSharePayload>>();

export const SafeShareViewer: React.FC<SafeShareViewerProps> = ({ token }) => {
  const [payload, setPayload] = useState<PublicSafeSharePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let promise = inFlightCache.get(token);
    if (!promise) {
      promise = api.getPublicSafeShare(token);
      inFlightCache.set(token, promise);
    }

    promise
      .then((res) => {
        if (!active) return;
        setPayload(res);
      })
      .catch((err: any) => {
        if (!active) return;
        setError(err?.message || 'This Safe Share link has expired or burned.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleSaveCopy = () => {
    if (!payload) return;
    const link = document.createElement('a');
    link.href = payload.image_data;
    link.download = `recall-safe-${payload.id}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="min-h-[100dvh] bg-[#F3F7FC] text-[#172B4D] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <RecallEmblem className="h-8 w-8" />
            <div>
              <h1 className="font-['Outfit'] text-base font-extrabold tracking-tight text-[#172B4D]">
                Recall<span className="text-[#3478F6]">.</span> Safe Drop
              </h1>
              <p className="text-[11px] text-slate-500 font-medium">
                Auto-redacted & time-limited visual share
              </p>
            </div>
          </div>

          <a
            href="/"
            className="inline-flex items-center gap-1 rounded-full liquid-glass-pill px-3 py-1.5 text-[11px] font-bold text-[#3478F6]"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Open Recall</span>
          </a>
        </div>

        <div className="liquid-glass-card rounded-[28px] p-4 space-y-3.5">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="h-8 w-8 text-[#3478F6] animate-pulse" />
              <span className="font-semibold">Decrypting Safe Drop...</span>
            </div>
          ) : error || !payload ? (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-2.5 px-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-500 border border-rose-100">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <h2 className="text-sm font-bold text-[#172B4D]">Link Self-Destructed or Expired</h2>
              <p className="text-xs text-slate-500 leading-relaxed max-w-xs">
                {error || 'This link is no longer active.'}
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200/70 px-2.5 py-1 text-[10.5px] font-bold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{payload.redacted_count} PII region{payload.redacted_count === 1 ? '' : 's'} masked</span>
                </span>

                {payload.is_final_view ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2.5 py-1 text-[10.5px] font-bold text-rose-700">
                    <Flame className="h-3.5 w-3.5" />
                    <span>Burned after this view</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-1 text-[10.5px] font-bold text-[#3478F6]">
                    <Clock className="h-3.5 w-3.5" />
                    <span>Expires {new Date(payload.expires_at).toLocaleString()}</span>
                  </span>
                )}
              </div>

              <div className="rounded-[20px] overflow-hidden bg-slate-950/5 border border-white/80">
                <img
                  src={payload.image_data}
                  alt={payload.title}
                  className="w-full max-h-[65dvh] object-contain mx-auto"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium truncate">
                  <Lock className="h-3 w-3 shrink-0 text-slate-400" />
                  <span className="truncate">{payload.title}</span>
                </div>

                <button
                  type="button"
                  onClick={handleSaveCopy}
                  className="inline-flex items-center gap-1 rounded-full liquid-glass-pill px-3 py-1.5 text-[11px] font-bold text-[#172B4D] cursor-pointer active:scale-95 transition-transform"
                >
                  <Download className="h-3.5 w-3.5 text-[#3478F6]" />
                  <span>Save Copy</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

