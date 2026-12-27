import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, Loader2, Share2, ScanSearch, AlertTriangle, Crown, X, RefreshCw } from 'lucide-react';
import type { IntakeSource } from '../plugins/recallIntake';

export type IntakeBannerPhase = 'syncing' | 'done' | 'error' | 'upgrade_required';

export interface IntakeBannerState {
  phase: IntakeBannerPhase;
  source: IntakeSource;
  current: number;
  total: number;
  message: string;
}

interface IntakeStatusPillProps {
  state: IntakeBannerState | null;
  onDismiss: () => void;
  onRetry?: () => void;
  onUpgrade?: () => void;
}

export const IntakeStatusPill: React.FC<IntakeStatusPillProps> = ({
  state,
  onDismiss,
  onRetry,
  onUpgrade,
}) => {
  return (
    <AnimatePresence>
      {state && (
        <motion.div
          key="intake-status-pill"
          initial={{ opacity: 0, y: -16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -12, scale: 0.96 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-x-0 z-[95] flex justify-center px-4 pointer-events-none"
          style={{ top: 'calc(70px + max(env(safe-area-inset-top, 0px), 28px))' }}
        >
          <div className="pointer-events-auto flex w-full max-w-[400px] items-center gap-2.5 rounded-[22px] liquid-glass-container px-3.5 py-2.5 shadow-lg shadow-[#172B4D]/12 border border-white/90">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] ${
                state.phase === 'done'
                  ? 'bg-emerald-500/15 text-emerald-600'
                  : state.phase === 'upgrade_required'
                  ? 'bg-amber-500/18 text-amber-600'
                  : state.phase === 'error'
                  ? 'bg-rose-500/15 text-rose-600'
                  : 'bg-[#3478F6]/12 text-[#3478F6]'
              }`}
            >
              {state.phase === 'syncing' ? (
                <Loader2 className="h-4 w-4 animate-spin stroke-[2.4]" />
              ) : state.phase === 'done' ? (
                <CheckCircle2 className="h-4 w-4 stroke-[2.4]" />
              ) : state.phase === 'upgrade_required' ? (
                <Crown className="h-4 w-4 stroke-[2.2]" />
              ) : state.phase === 'error' ? (
                <AlertTriangle className="h-4 w-4 stroke-[2.2]" />
              ) : state.source === 'share' ? (
                <Share2 className="h-4 w-4 stroke-[2.2]" />
              ) : (
                <ScanSearch className="h-4 w-4 stroke-[2.2]" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="text-[11.5px] font-bold text-[#172B4D] truncate leading-tight">
                  {state.source === 'share' ? 'Share-to-Recall' : 'Auto-Index Watcher'}
                </p>
                {state.phase === 'syncing' && state.total > 0 && (
                  <span className="shrink-0 rounded-full bg-[#3478F6]/12 px-1.5 py-0.5 font-mono text-[9.5px] font-extrabold text-[#3478F6]">
                    {state.current}/{state.total}
                  </span>
                )}
              </div>
              <p className="text-[10.5px] text-slate-500 font-medium leading-tight mt-0.5 line-clamp-1">
                {state.message}
              </p>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {state.phase === 'upgrade_required' && onUpgrade && (
                <button
                  type="button"
                  onClick={onUpgrade}
                  className="rounded-full bg-[#172B4D] px-2.5 py-1 text-[10px] font-extrabold text-white active:scale-95 transition-transform cursor-pointer"
                >
                  Upgrade
                </button>
              )}
              {state.phase === 'error' && onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  aria-label="Retry sync"
                  className="flex h-7 w-7 items-center justify-center rounded-full liquid-glass-pill text-[#3478F6] active:scale-90 transition-transform cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5 stroke-[2.2]" />
                </button>
              )}
              {state.phase !== 'syncing' && (
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label="Dismiss"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:text-slate-600 active:scale-90 transition-transform cursor-pointer"
                >
                  <X className="h-3.5 w-3.5 stroke-[2.2]" />
                </button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
