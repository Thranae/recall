import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  SlidersHorizontal,
  MessageSquare,
  Layers,
  Plus,
  Images,
  BarChart3,
  Trophy,
  Trash2,
  CheckCircle2,
  Loader2,
  ArrowRight,
  CheckSquare,
  Pencil,
  RotateCcw,
  Download,
  X,
  Crown,
  Wallet,
  BellRing,
  Copy,
  Check,
} from 'lucide-react';
import { api } from '../services/api';
import { downloadImageFile } from '../utils/fileDownload';
import { classifyScreenshotPrecisely } from '../utils/classifier';
import { useBackButton } from '../utils/backHandler';
import type { Screenshot, VaultInsightsSummary, ThreadGroup, VaultDigestResponse } from '../types';
import { ScreenshotCard } from './ScreenshotCard';
import { ThreadStitcherModal } from './ThreadStitcherModal';
import { VaultDigestModal } from './VaultDigestModal';
import { ClutterSweeperModal } from './ClutterSweeperModal';
import { SpendRadarModal } from './SpendRadarModal';

interface LibraryViewProps {
  screenshots: Screenshot[];
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  onSelectScreenshot: (id: string) => void;
  onOpenUpload: () => void;
  onRefresh?: () => void;
  filterQuery?: string;
  onFilterChange?: (q: string) => void;
  onQuickSearch?: (query: string) => void;
  onSelectionModeChange?: (active: boolean) => void;
  onActiveUndoChange?: (hasActiveUndo: boolean) => void;
  onModalStateChange?: (isOpen: boolean) => void;
  isPaid?: boolean;
  isPro?: boolean;
  onOpenSubscription?: () => void;
}

const CATEGORIES = [
  { id: 'all', label: 'All', icon: SlidersHorizontal },
  { id: 'chat', label: 'Chats', icon: MessageSquare },
  { id: 'other', label: 'Other', icon: Layers },
];

const QUICK_FILLER_WORDS = new Set(['a', 'an', 'the', 'in', 'on', 'with', 'of', 'for', 'and', 'to', 'me', 'my', 'find', 'show']);

export const LibraryView: React.FC<LibraryViewProps> = ({
  screenshots,
  selectedCategory,
  onSelectCategory,
  onSelectScreenshot,
  onOpenUpload,
  onRefresh,
  filterQuery = '',
  onFilterChange,
  onQuickSearch,
  onSelectionModeChange,
  onActiveUndoChange,
  onModalStateChange,
  isPaid = false,
  isPro = false,
  onOpenSubscription,
}) => {
  const hasPaidAccess = isPaid || isPro;
  const [showInsights, setShowInsights] = useState(false);
  const [insights, setInsights] = useState<VaultInsightsSummary | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [cleaningDuplicates, setCleaningDuplicates] = useState(false);

  // Threads, Digest, Spend Radar & Clutter Sweeper States
  const [threads, setThreads] = useState<ThreadGroup[]>([]);
  const [selectedThread, setSelectedThread] = useState<ThreadGroup | null>(null);
  const [selectedThreadInitialIndex, setSelectedThreadInitialIndex] = useState(0);
  const [isVaultDigestOpen, setIsVaultDigestOpen] = useState(false);
  const [isSpendRadarOpen, setIsSpendRadarOpen] = useState(false);
  const [isClutterSweeperOpen, setIsClutterSweeperOpen] = useState(false);
  const [digestPreview, setDigestPreview] = useState<VaultDigestResponse | null>(null);
  const [dismissedExpiryBanner, setDismissedExpiryBanner] = useState(false);
  const [copiedBannerCode, setCopiedBannerCode] = useState<string | null>(null);

  const fetchThreads = useCallback(() => {
    api
      .getThreads()
      .then((res) => setThreads(res.threads || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchThreads();
  }, [fetchThreads, screenshots]);

  // Paid Feature: Proactive Time-Aware Expiry Radar preview strip
  useEffect(() => {
    if (!hasPaidAccess || screenshots.filter((s) => s.processing_status === 'ready').length === 0) {
      setDigestPreview(null);
      return;
    }
    api
      .getVaultDigest()
      .then((res) => setDigestPreview(res))
      .catch(() => {});
  }, [hasPaidAccess, screenshots]);

  const threadByScreenshotId = useMemo(() => {
    const map = new Map<string, ThreadGroup>();
    for (const t of threads) {
      const ids =
        t.screenshotIds && t.screenshotIds.length > 0
          ? t.screenshotIds
          : t.screenshots?.map((s) => s.id) || [];
      for (const id of ids) {
        map.set(id, t);
      }
    }
    return map;
  }, [threads]);

  // Multi-Select & Batch Delete State
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());

  // Delete Confirmation Popup & 5-Second Undo State
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    ids: string[];
    count: number;
    timer: ReturnType<typeof setTimeout>;
    interval: ReturnType<typeof setInterval>;
    expiresAt: number;
  } | null>(null);
  const [undoSecondsRemaining, setUndoSecondsRemaining] = useState(5);
  const pendingDeleteRef = useRef<typeof pendingDelete>(null);
  pendingDeleteRef.current = pendingDelete;

  // Flush any pending background deletion on unmount
  useEffect(() => {
    return () => {
      onActiveUndoChange?.(false);
      if (pendingDeleteRef.current) {
        const { ids, timer, interval } = pendingDeleteRef.current;
        clearTimeout(timer);
        clearInterval(interval);
        void Promise.all(ids.map((id) => api.deleteScreenshot(id)));
      }
    };
  }, [onActiveUndoChange]);

  // Single Screenshot Renaming State
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameSuccessInfo, setRenameSuccessInfo] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (!renameSuccessInfo) return;
    const timer = setTimeout(() => setRenameSuccessInfo(null), 6000);
    return () => clearTimeout(timer);
  }, [renameSuccessInfo]);

  // Notify parent of selection mode changes so bottom navigation hides cleanly
  useEffect(() => {
    onSelectionModeChange?.(isSelectionMode);
  }, [isSelectionMode, onSelectionModeChange]);

  // Notify parent of active undo status so bottom nav stays hidden during undo window
  useEffect(() => {
    onActiveUndoChange?.(!!pendingDelete);
  }, [pendingDelete, onActiveUndoChange]);

  // Notify parent of modal open state so top and bottom navbars hide cleanly
  const isAnyModalOpen =
    Boolean(selectedThread) || isVaultDigestOpen || isSpendRadarOpen || isClutterSweeperOpen;
  useEffect(() => {
    onModalStateChange?.(isAnyModalOpen);
  }, [isAnyModalOpen, onModalStateChange]);

  // Synchronize deletedIds cleanup when screenshots list updates from parent
  useEffect(() => {
    if (deletedIds.size > 0) {
      setDeletedIds((prev) => {
        const serverIds = new Set(screenshots.map((s) => s.id));
        const next = new Set<string>();
        for (const id of prev) {
          if (serverIds.has(id)) {
            next.add(id);
          }
        }
        return next;
      });
    }
  }, [screenshots, deletedIds.size]);

  const chatCount = screenshots.filter((s) => (s.processing_status === 'ready' ? classifyScreenshotPrecisely(s) : s.category) === 'chat').length;
  const otherCount = screenshots.filter((s) => (s.processing_status === 'ready' ? classifyScreenshotPrecisely(s) : s.category) !== 'chat').length;

  const filteredScreenshots = useMemo(() => {
    const raw = filterQuery.trim().toLowerCase();
    const tokens = raw
      .replace(/[^\w\s-]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 0 && !QUICK_FILLER_WORDS.has(t));

    const matched = screenshots
      .filter((s) => !deletedIds.has(s.id))
      .filter((s) => {
        const sCat = s.processing_status === 'ready' ? classifyScreenshotPrecisely(s) : s.category;
        if (selectedCategory === 'chat' && sCat !== 'chat') return false;
        if (selectedCategory === 'other' && sCat === 'chat') return false;
        if (tokens.length > 0) {
          const haystack = `${s.original_filename || ''} ${s.visual_description || ''} ${(s.tags || []).join(' ')} ${s.ocr_text || ''}`.toLowerCase();
          return tokens.every((tok) => haystack.includes(tok));
        }
        return true;
      });

    if (raw.length > 0) {
      return [...matched].sort((a, b) => {
        const aName = (a.original_filename || '').toLowerCase();
        const bName = (b.original_filename || '').toLowerCase();
        const aScore = aName === raw ? 4 : aName.startsWith(raw) ? 3 : aName.includes(raw) ? 2 : 0;
        const bScore = bName === raw ? 4 : bName.startsWith(raw) ? 3 : bName.includes(raw) ? 2 : 0;
        if (aScore !== bScore) return bScore - aScore;
        return 0;
      });
    }

    return matched;
  }, [screenshots, selectedCategory, filterQuery, deletedIds]);

  const handleCardLongPress = useCallback((id: string) => {
    setIsSelectionMode(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    const visibleIds = filteredScreenshots.map((s) => s.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleIds));
    }
  }, [filteredScreenshots, selectedIds]);

  const handleOpenRename = useCallback(() => {
    if (selectedIds.size !== 1) return;
    const targetId = Array.from(selectedIds)[0];
    const targetScreenshot = screenshots.find((s) => s.id === targetId);
    if (!targetScreenshot) return;
    setRenameTarget({ id: targetId, name: targetScreenshot.original_filename });
    setRenameInput(targetScreenshot.original_filename);
  }, [selectedIds, screenshots]);

  const handleDownloadFile = async (id: string, filename: string) => {
    const cleanFilename = filename.endsWith('.png') || filename.endsWith('.jpg') || filename.endsWith('.jpeg') || filename.endsWith('.webp')
      ? filename
      : `${filename}.png`;
    const url = api.getImageUrl(id, cleanFilename);
    await downloadImageFile(url, cleanFilename);
  };

  const handleSaveRename = async (shouldDownload = false) => {
    if (!renameTarget || !renameInput.trim() || isRenaming) return;
    const trimmed = renameInput.trim();
    const targetId = renameTarget.id;
    setIsRenaming(true);
    try {
      if (trimmed !== renameTarget.name) {
        await api.renameScreenshot(targetId, trimmed);
      }
      setRenameSuccessInfo({ id: targetId, name: trimmed });
      setRenameTarget(null);
      setIsSelectionMode(false);
      setSelectedIds(new Set());
      onRefresh?.();
      if (shouldDownload) {
        await handleDownloadFile(targetId, trimmed);
      }
    } catch (err) {
      console.error('Failed to rename screenshot:', err);
    } finally {
      setIsRenaming(false);
    }
  };

  const handleExitSelectionMode = useCallback(() => {
    setIsSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const handleConfirmDelete = () => {
    if (selectedIds.size === 0) return;

    const idsToDelete = Array.from(selectedIds);

    // 1. Instantly dismiss the confirmation modal and multi-select dock so user sees the deleting state directly on cards
    setShowDeleteConfirm(false);
    setIsSelectionMode(false);
    setSelectedIds(new Set());

    // 2. Mark cards as actively deleting so user visibly sees the 5-second iPhone deleting countdown & circular arc
    setDeletingIds(new Set(idsToDelete));

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate([16, 32, 16]);
      } catch {}
    }

    // Flush any previous pending deletion to server immediately
    if (pendingDeleteRef.current) {
      const prev = pendingDeleteRef.current;
      clearTimeout(prev.timer);
      clearInterval(prev.interval);
      void Promise.all(prev.ids.map((id) => api.deleteScreenshot(id)));
    }

    // 3. Start 5-second animated countdown window
    const durationMs = 5000;
    const expiresAt = Date.now() + durationMs;
    setUndoSecondsRemaining(5);

    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setUndoSecondsRemaining(remaining);
    }, 200);

    const timer = setTimeout(async () => {
      clearInterval(interval);
      // At 5 seconds: trigger exit dissolution animation and commit deletion
      setDeletingIds(new Set());
      setDeletedIds((prev) => new Set([...prev, ...idsToDelete]));
      setPendingDelete(null);
      try {
        await Promise.all(idsToDelete.map((id) => api.deleteScreenshot(id)));
      } catch (err) {
        console.error('Failed to commit delete:', err);
      } finally {
        onRefresh?.();
      }
    }, durationMs);

    setPendingDelete({
      ids: idsToDelete,
      count: idsToDelete.length,
      timer,
      interval,
      expiresAt,
    });
  };

  const handleUndoDelete = useCallback(() => {
    if (!pendingDeleteRef.current) return;
    const { ids, timer, interval } = pendingDeleteRef.current;
    clearTimeout(timer);
    clearInterval(interval);
    setPendingDelete(null);

    // Instantly cancel deleting state and restore items with fluid spring
    setDeletingIds(new Set());
    setDeletedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        next.delete(id);
      }
      return next;
    });

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(20);
      } catch {}
    }
  }, []);

  // Back Button Navigation Registration
  useBackButton(
    'lib-thread-reel',
    70,
    () => {
      setSelectedThread(null);
      setSelectedThreadInitialIndex(0);
      return true;
    },
    Boolean(selectedThread)
  );

  useBackButton(
    'lib-vault-digest',
    70,
    () => {
      setIsVaultDigestOpen(false);
      return true;
    },
    isVaultDigestOpen
  );

  useBackButton(
    'lib-spend-radar',
    70,
    () => {
      setIsSpendRadarOpen(false);
      return true;
    },
    isSpendRadarOpen
  );

  useBackButton(
    'lib-clutter-sweeper',
    70,
    () => {
      setIsClutterSweeperOpen(false);
      return true;
    },
    isClutterSweeperOpen
  );

  useBackButton(
    'lib-insights-panel',
    65,
    () => {
      setShowInsights(false);
      return true;
    },
    showInsights
  );

  useBackButton(
    'lib-selection-mode',
    60,
    () => {
      handleExitSelectionMode();
      return true;
    },
    isSelectionMode
  );

  const handleToggleInsights = async () => {
    const next = !showInsights;
    setShowInsights(next);
    if (next && !insights && screenshots.length > 0) {
      setLoadingInsights(true);
      try {
        const res = await api.getVaultInsights();
        setInsights(res);
      } catch (err) {
        console.warn('Could not load insights:', err);
      } finally {
        setLoadingInsights(false);
      }
    }
  };

  const handleCleanDuplicates = async () => {
    if (!insights || insights.duplicate_groups.length === 0 || cleaningDuplicates) return;
    if (!isPro) {
      onOpenSubscription?.();
      return;
    }
    setCleaningDuplicates(true);
    try {
      const idsToDelete = insights.duplicate_groups.flatMap((g) => g.duplicates.map((d) => d.id));
      await api.cleanDuplicates(idsToDelete);
      const refreshed = await api.getVaultInsights();
      setInsights(refreshed);
      onRefresh?.();
    } catch (err) {
      console.error('Duplicate cleanup failed:', err);
    } finally {
      setCleaningDuplicates(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 pt-1 pb-36 space-y-3">
      {/* 1. Symmetrical Liquid Glass Filter Chips (3 Individual Chips) */}
      <div className="grid grid-cols-3 gap-2.5 w-full">
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const isSelected = selectedCategory === cat.id;
          const count =
            cat.id === 'all'
              ? screenshots.length
              : cat.id === 'chat'
                ? chatCount
                : otherCount;

          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.vibrate) {
                  try {
                    navigator.vibrate(8);
                  } catch {}
                }
                if (isSelected) {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                } else {
                  onSelectCategory(cat.id);
                }
              }}
              className={`liquid-filter-chip w-full flex items-center justify-center gap-1.5 px-3 py-2 cursor-pointer ${
                isSelected ? 'liquid-filter-chip-active' : ''
              }`}
            >
              <Icon className={`h-3.5 w-3.5 shrink-0 stroke-[2.2] ${isSelected ? 'text-[#3478F6]' : 'text-slate-500'}`} />
              <span className="whitespace-nowrap text-[12px] font-semibold">{cat.label}</span>
              <span className={`text-[10px] font-mono ml-0.5 px-1.5 py-0.5 rounded-full ${isSelected ? 'bg-[#B9D9FF]/40 text-[#3478F6] font-bold' : 'bg-slate-200/60 text-slate-500 font-semibold'}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 2. Library Status Strip */}
      <div className="flex items-center justify-between px-1 pt-1">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-extrabold text-[#172B4D] text-[16px] tracking-tight whitespace-nowrap">
            {selectedCategory === 'all'
              ? 'All Screenshots'
              : selectedCategory === 'chat'
                ? 'Conversations'
                : 'Other Screenshots'}
          </h2>
          <span className="liquid-filter-chip liquid-filter-chip-xs !font-bold font-mono text-[#3478F6] shrink-0">
            {filteredScreenshots.length}
          </span>
        </div>

        {isSelectionMode && (
          <button
            type="button"
            onClick={handleExitSelectionMode}
            className="plump-glass-pill inline-flex items-center gap-1 rounded-full px-3.5 text-xs font-bold text-[#3478F6] cursor-pointer shadow-xs active:scale-95 transition-transform"
          >
            <CheckSquare className="w-3.5 h-3.5 stroke-[2.4] text-[#3478F6]" />
            <span>Done</span>
          </button>
        )}
      </div>

      {/* 3. Balanced Plump Action Strip (No Clipping, Paid Access Gated) */}
      {!isSelectionMode && screenshots.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 pb-1 px-0.5">
          {/* Digest / Expiry Radar Chip (Paid) */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!hasPaidAccess) {
                  onOpenSubscription?.();
                  return;
                }
                setIsVaultDigestOpen(true);
              }}
              className="plump-glass-pill !overflow-visible h-8.5 flex items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-bold text-amber-700 active:scale-95 cursor-pointer shadow-xs transition-transform"
              title="Time-Aware Expiry & Vault Digest (Coupons, Events, Bills)"
            >
              <Layers className="h-3.5 w-3.5 text-amber-500 stroke-[2.2] shrink-0" />
              <span className="font-bold tracking-tight whitespace-nowrap">Digest</span>
            </button>
            {!hasPaidAccess && (
              <span className="absolute -top-1.5 -right-0.5 z-20 pointer-events-none px-1.5 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-amber-600 text-[7.5px] font-black uppercase text-white shadow-xs border border-white tracking-wider leading-none">
                PAID
              </span>
            )}
          </div>

          {/* Spend & Receipt Radar Chip (Paid) */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!hasPaidAccess) {
                  onOpenSubscription?.();
                  return;
                }
                setIsSpendRadarOpen(true);
              }}
              className="plump-glass-pill !overflow-visible h-8.5 flex items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-bold text-emerald-700 active:scale-95 cursor-pointer shadow-xs transition-transform"
              title="Spend & Receipt Radar Ledger + CSV Export"
            >
              <Wallet className="h-3.5 w-3.5 text-emerald-600 stroke-[2.2] shrink-0" />
              <span className="font-bold tracking-tight whitespace-nowrap">Spend</span>
            </button>
            {!hasPaidAccess && (
              <span className="absolute -top-1.5 -right-0.5 z-20 pointer-events-none px-1.5 py-0.5 rounded-full bg-gradient-to-r from-emerald-500 to-emerald-600 text-[7.5px] font-black uppercase text-white shadow-xs border border-white tracking-wider leading-none">
                PAID
              </span>
            )}
          </div>

          {/* Clean Chip (Pro) */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!isPro) {
                  onOpenSubscription?.();
                  return;
                }
                setIsClutterSweeperOpen(true);
              }}
              className="plump-glass-pill !overflow-visible h-8.5 flex items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-bold text-rose-700 active:scale-95 cursor-pointer shadow-xs transition-transform"
              title="Smart Declutter Memory Broom"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-500 stroke-[2.2] shrink-0" />
              <span className="font-bold tracking-tight whitespace-nowrap">Clean</span>
            </button>
            {!isPro && (
              <span className="absolute -top-1.5 -right-0.5 z-20 pointer-events-none px-1.5 py-0.5 rounded-full bg-gradient-to-r from-rose-500 to-rose-600 text-[7.5px] font-black uppercase text-white shadow-xs border border-white tracking-wider leading-none">
                PRO
              </span>
            )}
          </div>

          {/* Insights Chip */}
          <button
            type="button"
            onClick={handleToggleInsights}
            className={`plump-glass-pill shrink-0 h-8.5 flex items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-bold transition-transform active:scale-95 cursor-pointer shadow-xs ${
              showInsights
                ? '!bg-[#3478F6] !text-white shadow-xs'
                : 'text-indigo-700'
            }`}
            title="Vault Intelligence & Duplicate Radar"
          >
            <BarChart3 className={`h-3.5 w-3.5 stroke-[2.2] shrink-0 ${showInsights ? 'text-white' : 'text-indigo-500'}`} />
            <span className="font-bold tracking-tight whitespace-nowrap">{loadingInsights ? '…' : 'Insights'}</span>
          </button>

          {/* Select Chip */}
          <button
            type="button"
            onClick={() => setIsSelectionMode(true)}
            className="plump-glass-pill shrink-0 h-8.5 flex items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-bold text-[#3478F6] active:scale-95 cursor-pointer shadow-xs transition-transform"
            title="Select Multiple Screenshots"
          >
            <CheckSquare className="h-3.5 w-3.5 stroke-[2.4] text-[#3478F6] shrink-0" />
            <span className="font-bold tracking-tight whitespace-nowrap">Select</span>
          </button>
        </div>
      )}

      {/* Time-Aware Expiry & Proactive Strip (Paid Feature) */}
      {hasPaidAccess &&
        !dismissedExpiryBanner &&
        !isSelectionMode &&
        digestPreview &&
        digestPreview.total_insights > 0 && (
          <div className="liquid-glass-card rounded-[20px] p-3 flex items-center justify-between gap-2.5 border border-amber-200/70">
            <button
              type="button"
              onClick={() => setIsVaultDigestOpen(true)}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600">
                <BellRing className="h-4 w-4 stroke-[2.2]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11.5px] font-bold text-[#172B4D] truncate">
                  {digestPreview.events.find((e) => e.isUpcoming)?.title ||
                    (digestPreview.discounts[0]
                      ? `${digestPreview.discounts[0].brand} code ${digestPreview.discounts[0].code}`
                      : digestPreview.bills[0]
                      ? `${digestPreview.bills[0].biller} • ${digestPreview.bills[0].amount}`
                      : `${digestPreview.total_insights} active reminders`)}
                </p>
                <p className="text-[10px] text-amber-700 font-semibold truncate">
                  {digestPreview.discounts.length} codes • {digestPreview.events.length} events • {digestPreview.bills.length} bills
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {digestPreview.discounts[0]?.code && (
                <button
                  type="button"
                  onClick={() => {
                    const code = digestPreview.discounts[0].code;
                    navigator.clipboard?.writeText(code);
                    setCopiedBannerCode(code);
                    setTimeout(() => setCopiedBannerCode(null), 1800);
                  }}
                  className="inline-flex items-center gap-1 rounded-full liquid-glass-pill px-2.5 py-1 text-[10px] font-bold text-[#3478F6] cursor-pointer active:scale-95"
                >
                  {copiedBannerCode === digestPreview.discounts[0].code ? (
                    <Check className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedBannerCode === digestPreview.discounts[0].code ? 'Copied' : 'Copy'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedExpiryBanner(true)}
                aria-label="Dismiss expiry reminder"
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

      {/* Collapsible Vault Insights & Duplicate Radar Panel */}
      <AnimatePresence>
        {showInsights && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            className="liquid-glass-card rounded-[22px] p-4 space-y-3"
          >
            {loadingInsights || !insights ? (
              <div className="flex items-center justify-center gap-2 py-3 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-[#3478F6]" />
                <span>Analyzing library insights...</span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-[14px] bg-white/75 border border-white p-2">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Chats</p>
                    <p className="text-sm font-bold text-[#172B4D] font-mono">
                      {insights.category_counts.chat || 0}
                    </p>
                  </div>
                  <div className="rounded-[14px] bg-white/75 border border-white p-2">
                    <p className="text-[10px] font-bold text-slate-400 uppercase flex items-center justify-center gap-1">
                      <Trophy className="h-2.5 w-2.5 text-amber-600" />
                      <span>Best Kills</span>
                    </p>
                    <p className="text-sm font-bold text-amber-700 font-mono">
                      {insights.gaming.best_kills}
                    </p>
                  </div>
                  <div className="rounded-[14px] bg-white/75 border border-white p-2">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Wins</p>
                    <p className="text-sm font-bold text-emerald-700 font-mono">
                      {insights.gaming.chicken_dinners}
                    </p>
                  </div>
                </div>

                {insights.top_colors.length > 0 && (
                  <div className="flex items-center justify-between gap-2 text-[11px] px-0.5">
                    <span className="font-semibold text-slate-500">Top Colors</span>
                    <div className="flex flex-wrap gap-1 justify-end">
                      {insights.top_colors.slice(0, 4).map((c) => (
                        <button
                          key={c.color}
                          type="button"
                          onClick={() => onFilterChange?.(c.color)}
                          className="rounded-full bg-white/80 border border-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 capitalize active:text-[#3478F6] cursor-pointer"
                        >
                          {c.color} ({c.count})
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between rounded-[14px] bg-white/75 border border-white px-3 py-2">
                  <div className="flex items-center gap-2 text-[11px]">
                    {insights.duplicate_count > 0 ? (
                      <>
                        <Trash2 className="h-3.5 w-3.5 text-amber-600" />
                        <span className="font-semibold text-slate-700">
                          {insights.duplicate_count} near-duplicate{insights.duplicate_count === 1 ? '' : 's'} found
                        </span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="font-semibold text-slate-600">No duplicate clutter</span>
                      </>
                    )}
                  </div>
                  {insights.duplicate_count > 0 && (
                    <button
                      type="button"
                      onClick={handleCleanDuplicates}
                      disabled={cleaningDuplicates}
                      className="rounded-full bg-rose-500 text-white px-2.5 py-1 text-[10px] font-bold active:scale-95 cursor-pointer disabled:opacity-50 flex items-center gap-1"
                    >
                      {!isPro && <Crown className="w-2.5 h-2.5 text-amber-300" />}
                      <span>{cleaningDuplicates ? 'Cleaning...' : isPro ? 'Clean All' : 'Clean (Pro)'}</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3. Screenshots Gallery Grid */}
      {filteredScreenshots.length === 0 && filterQuery.trim() && screenshots.length > 0 ? (
        <div className="liquid-glass-card rounded-[24px] p-6 text-center my-4 space-y-3">
          <p className="text-sm font-bold text-[#172B4D]">No quick matches for "{filterQuery.trim()}"</p>
          <p className="text-xs text-slate-500">
            Run Deep AI Search for semantic synonyms, chat flow sequences, or numeric game stats.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onFilterChange?.('')}
              className="inline-flex h-9 items-center justify-center rounded-full liquid-glass-pill px-4 text-xs font-semibold text-slate-600 active:scale-95 cursor-pointer"
            >
              Clear
            </button>
            {onQuickSearch && (
              <button
                type="button"
                onClick={() => onQuickSearch(filterQuery.trim())}
                className="inline-flex h-9 items-center justify-center gap-1 rounded-full liquid-btn-primary px-4 text-xs font-semibold text-white active:scale-95 cursor-pointer"
              >
                <span>Deep AI Search</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      ) : filteredScreenshots.length === 0 ? (
        <div className="liquid-glass-card rounded-[26px] p-6 text-center my-4 space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-[20px] liquid-icon-pod text-[#3478F6]">
            <Images className="h-6 w-6 stroke-[2]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[#172B4D] tracking-tight">Your Personal Knowledge Base</h3>
            <p className="mt-1 text-xs text-slate-500 max-w-xs mx-auto leading-relaxed font-normal">
              Drop chat conversations, gaming scoreboards, flight tickets, or receipts. Recall extracts and connects every message and stat automatically.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1 text-left">
            <div className="rounded-[16px] bg-white/70 border border-white/90 p-2.5">
              <span className="text-[10px] font-bold text-[#3478F6] uppercase tracking-wider block">Relational</span>
              <p className="text-[11px] font-semibold text-slate-700 mt-0.5 leading-tight">Chat Thread Links</p>
            </div>
            <div className="rounded-[16px] bg-white/70 border border-white/90 p-2.5">
              <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">Stats</span>
              <p className="text-[11px] font-semibold text-slate-700 mt-0.5 leading-tight">Score & Kills</p>
            </div>
            <div className="rounded-[16px] bg-white/70 border border-white/90 p-2.5">
              <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">Private</span>
              <p className="text-[11px] font-semibold text-slate-700 mt-0.5 leading-tight">User Scoped</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenUpload}
            className="w-full flex h-11 items-center justify-center gap-2 rounded-full px-5 text-xs font-semibold text-white liquid-btn-primary active:scale-95 transition-all cursor-pointer shadow-sm"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            <span>Upload First Screenshot</span>
          </button>
        </div>
      ) : (
        <div className="relative w-full">
          <div className="grid grid-cols-2 gap-3.5 relative">
            {filteredScreenshots.map((s) => (
              <ScreenshotCard
                key={s.id}
                screenshot={s}
                onClick={() => onSelectScreenshot(s.id)}
                isSelectionMode={isSelectionMode}
                isSelected={selectedIds.has(s.id)}
                isDeleting={deletingIds.has(s.id)}
                deleteCountdown={deletingIds.has(s.id) ? undoSecondsRemaining : undefined}
                onUndoDelete={handleUndoDelete}
                onToggleSelect={() => handleToggleSelect(s.id)}
                onLongPress={() => handleCardLongPress(s.id)}
                threadGroup={threadByScreenshotId.get(s.id)}
                onOpenThreadReel={(t, initialIndex) => {
                  if (!isPro) {
                    onOpenSubscription?.();
                    return;
                  }
                  setSelectedThread(t);
                  setSelectedThreadInitialIndex(initialIndex ?? 0);
                }}
              />
            ))}
          </div>
        </div>
      )}

      {/* 4. Floating Plump Liquid Glass Multi-Select Action Dock */}
      <AnimatePresence>
        {isSelectionMode && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 50, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="fixed bottom-0 inset-x-0 z-50 pointer-events-none select-none"
            style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            {/* Subtle Cloudy Footer Blur under Selection Bar */}
            <div
              className="absolute inset-x-0 bottom-0 pointer-events-none -z-10"
              style={{
                height: 'calc(88px + env(safe-area-inset-bottom, 0px))',
                background:
                  'linear-gradient(to top, rgba(243, 247, 252, 0.94) 0%, rgba(235, 243, 253, 0.45) 45%, transparent 100%)',
                backdropFilter: 'blur(10px)',
                WebkitBackdropFilter: 'blur(10px)',
                maskImage: 'linear-gradient(to top, black 40%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to top, black 40%, transparent 100%)',
              }}
            />

            <div className="max-w-md mx-auto px-2.5 pb-2.5">
              <div className="pointer-events-auto relative rounded-[40px] nav-glass-bar px-2.5 py-1.5 shadow-[0_16px_40px_rgba(23,43,77,0.16)] flex items-center justify-between gap-1.5 overflow-hidden">
                {/* Top Specular Hairline */}
                <div
                  className="pointer-events-none absolute top-0 left-6 right-6 h-px z-10 rounded-full"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.95) 30%, rgba(255,255,255,1) 50%, rgba(255,255,255,0.95) 70%, transparent 100%)',
                  }}
                />

                {/* Left Side: Plump Liquid Badge + Select All Pill */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="plump-liquid-badge flex h-8 min-w-8 px-2 items-center justify-center rounded-full text-white text-[11px] font-bold font-mono shrink-0 select-none">
                    {selectedIds.size}
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    className="plump-glass-pill flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[11px] font-bold text-[#3478F6] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CheckSquare className="h-3.5 w-3.5 stroke-[2.4] shrink-0" />
                    <span className="leading-none whitespace-nowrap">
                      {filteredScreenshots.length > 0 && selectedIds.size === filteredScreenshots.length
                        ? 'Deselect'
                        : 'Select All'}
                    </span>
                  </button>
                </div>

                {/* Right Side: Plump Liquid Action Buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedIds.size === 1 && (
                    <button
                      type="button"
                      onClick={handleOpenRename}
                      className="plump-liquid-blue-btn flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[11px] font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Pencil className="h-3 w-3 stroke-[2.4] shrink-0" />
                      <span className="leading-none whitespace-nowrap">Rename</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(true)}
                    disabled={selectedIds.size === 0}
                    className={`plump-liquid-rose-btn flex items-center gap-1.5 h-8 px-2.5 rounded-full text-[11px] font-bold text-white whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedIds.size === 0 ? 'opacity-50 cursor-not-allowed saturate-50' : ''
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5 stroke-[2.4] shrink-0" />
                    <span className="leading-none whitespace-nowrap">
                      Delete{selectedIds.size > 1 ? ` (${selectedIds.size})` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExitSelectionMode}
                    className="plump-glass-pill flex items-center justify-center h-8 px-3 rounded-full text-[11px] font-bold text-[#172B4D] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span className="leading-none whitespace-nowrap">Done</span>
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5. Rename Screenshot Modal */}
      <AnimatePresence>
        {renameTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ type: 'spring', stiffness: 400, damping: 28 }}
              className="w-full max-w-sm rounded-[32px] bg-white/95 backdrop-blur-2xl border border-white p-5 shadow-2xl space-y-4"
            >
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-[#172B4D]">Rename Screenshot</h3>
                <p className="text-xs text-slate-500">
                  Give this screenshot a descriptive name so you can search and find it easily anytime.
                </p>
              </div>

              <input
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveRename(false);
                  if (e.key === 'Escape') setRenameTarget(null);
                }}
                autoFocus
                placeholder="e.g. Flight Ticket to Tokyo..."
                className="w-full rounded-[18px] liquid-glass-input px-3.5 py-2.5 text-xs font-bold text-[#172B4D] placeholder:text-slate-400 shadow-inner focus:outline-none focus:ring-2 focus:ring-[#3478F6]/30 transition-all"
              />

              <div className="flex items-center justify-end gap-2 pt-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setRenameTarget(null)}
                  disabled={isRenaming}
                  className="plump-glass-pill rounded-full px-3.5 py-1.5 text-xs font-bold text-slate-600 active:text-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveRename(false)}
                  disabled={isRenaming || !renameInput.trim()}
                  className="plump-glass-pill rounded-full px-3.5 py-1.5 text-xs font-bold text-[#3478F6] border border-[#3478F6]/30 active:bg-blue-50/60 cursor-pointer disabled:opacity-50"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveRename(true)}
                  disabled={isRenaming || !renameInput.trim()}
                  className="plump-liquid-blue-btn flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold text-white shadow-xs cursor-pointer disabled:opacity-50"
                  title="Save renamed screenshot and download immediately"
                >
                  {isRenaming ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5 stroke-[2.3]" />
                      <span>Save & Download</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5b. Floating Success Pill with Download Option */}
      <AnimatePresence>
        {renameSuccessInfo && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 450, damping: 30 }}
            className="fixed bottom-24 left-1/2 -translate-x-1/2 z-40 max-w-sm w-[92%] flex items-center justify-between gap-3 px-4 py-2.5 rounded-full bg-white/95 backdrop-blur-xl border border-blue-200/60 shadow-lg text-xs"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="flex h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="font-semibold text-slate-800 truncate">
                Renamed to <strong className="text-[#3478F6]">{renameSuccessInfo.name}</strong>
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => handleDownloadFile(renameSuccessInfo.id, renameSuccessInfo.name)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-white bg-[#3478F6] active:bg-blue-600 active:scale-95 transition-all shadow-2xs cursor-pointer"
              >
                <Download className="h-3 w-3 stroke-[2.4]" />
                <span>Download</span>
              </button>
              <button
                type="button"
                onClick={() => setRenameSuccessInfo(null)}
                className="p-1 rounded-full text-slate-400 active:text-slate-600 cursor-pointer"
                aria-label="Dismiss"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 6. Delete Confirmation Modal */}
      <AnimatePresence>
        {showDeleteConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 8 }}
              transition={{ duration: 0.15 }}
              className="w-full max-w-sm rounded-[32px] bg-white/95 backdrop-blur-2xl border border-white p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="plump-liquid-rose-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl shadow-sm">
                  <Trash2 className="h-5 w-5 stroke-[2.4] text-white" />
                </div>
                <div className="space-y-1 min-w-0">
                  <h3 className="text-[14px] font-bold text-[#172B4D] leading-snug">
                    Delete {selectedIds.size === 1 ? 'this screenshot' : `${selectedIds.size} screenshots`}?
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed font-medium">
                    {selectedIds.size === 1
                      ? 'This screenshot will be removed from your vault. You can undo this within 5 seconds.'
                      : `These ${selectedIds.size} screenshots will be removed from your vault. You can undo this within 5 seconds.`}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(false)}
                  className="plump-glass-pill rounded-full px-4 py-2 text-xs font-bold text-slate-700 active:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="plump-liquid-rose-btn flex items-center gap-1.5 rounded-full px-4.5 py-2 text-xs font-bold text-white shadow-xs cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5 stroke-[2.4]" />
                  <span>Delete</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 7. 5-Second Floating Undo Banner Elevated Above Bottom Dock */}
      <AnimatePresence>
        {pendingDelete && (
          <motion.div
            initial={{ opacity: 0, y: 30, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 420, damping: 28 }}
            className="fixed inset-x-0 z-50 pointer-events-none select-none"
            style={{ bottom: 'calc(5.75rem + env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="max-w-md mx-auto px-4">
              <div className="pointer-events-auto relative overflow-hidden rounded-[40px] nav-glass-bar px-3.5 py-2 shadow-[0_16px_40px_rgba(23,43,77,0.22)] border border-white/95 flex items-center justify-between gap-2.5">
                {/* Top Specular Hairline */}
                <div
                  className="pointer-events-none absolute top-0 left-6 right-6 h-px z-10 rounded-full"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.95) 30%, rgba(255,255,255,1) 50%, rgba(255,255,255,0.95) 70%, transparent 100%)',
                  }}
                />

                {/* 5-Second Animated Countdown Progress Bar at Bottom of Pill */}
                <div className="pointer-events-none absolute bottom-0 inset-x-0 h-[2.5px] bg-slate-200/50 overflow-hidden">
                  <motion.div
                    initial={{ width: '100%' }}
                    animate={{ width: '0%' }}
                    transition={{ duration: 5, ease: 'linear' }}
                    className="h-full bg-gradient-to-r from-[#3478F6] to-[#5392FF]"
                  />
                </div>

                {/* Left Info: Trash Icon + Text */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="plump-liquid-rose-btn flex h-8 w-8 items-center justify-center rounded-full shrink-0">
                    <Trash2 className="h-4 w-4 stroke-[2.4] text-white" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#172B4D] leading-tight truncate">
                      Deleted {pendingDelete.count} {pendingDelete.count === 1 ? 'screenshot' : 'screenshots'}
                    </p>
                    <p className="text-[10px] font-semibold text-slate-500 leading-none mt-0.5">
                      Undo available for {undoSecondsRemaining}s
                    </p>
                  </div>
                </div>

                {/* Right Actions: Plumpy Liquid Glass Undo Button */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleUndoDelete}
                    className="plump-liquid-blue-btn flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-bold text-white cursor-pointer active:scale-95"
                  >
                    <RotateCcw className="h-3.5 w-3.5 stroke-[2.4]" />
                    <span className="whitespace-nowrap">Undo ({undoSecondsRemaining}s)</span>
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Feature 1: Seamless Conversation Thread Reel Modal */}
      <ThreadStitcherModal
        isOpen={Boolean(selectedThread)}
        thread={selectedThread}
        initialIndex={selectedThreadInitialIndex}
        onClose={() => {
          setSelectedThread(null);
          setSelectedThreadInitialIndex(0);
        }}
        onSelectScreenshot={(id) => {
          setSelectedThread(null);
          setSelectedThreadInitialIndex(0);
          onSelectScreenshot(id);
        }}
      />

      {/* Feature 3: Proactive Vault Digest Modal */}
      <VaultDigestModal
        isOpen={isVaultDigestOpen}
        onClose={() => setIsVaultDigestOpen(false)}
        onSelectScreenshot={(id) => {
          setIsVaultDigestOpen(false);
          onSelectScreenshot(id);
        }}
      />

      {/* Feature 3b: Spend & Receipt Radar Modal (Paid) */}
      <SpendRadarModal
        isOpen={isSpendRadarOpen}
        onClose={() => setIsSpendRadarOpen(false)}
        onSelectScreenshot={(id) => {
          setIsSpendRadarOpen(false);
          onSelectScreenshot(id);
        }}
      />

      {/* Feature 4: Smart Clutter Sweeper Modal */}
      <ClutterSweeperModal
        isOpen={isClutterSweeperOpen}
        onClose={() => setIsClutterSweeperOpen(false)}
        onPurged={() => {
          onRefresh?.();
          fetchThreads();
        }}
      />
    </div>
  );
};
