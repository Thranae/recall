import React, { useState, useEffect } from 'react';
import { RefreshCw, Cpu, Loader2, User as UserIcon, Shield, Database, Lock, LogOut, CheckCircle2, Trash2, CopyCheck, Smartphone, Maximize2, Minimize2, Crown, Layers, ArrowRight, Zap, Fingerprint, EyeOff, KeyRound, Share2, ScanSearch, BellRing, History } from 'lucide-react';
import { api } from '../services/api';
import { recallIntake, type RecallIntakeStatus } from '../plugins/recallIntake';
import { isNativePlatform, isFullscreenActive, toggleStatusBar } from '../utils/statusBar';
import {
  isPlatformBiometricAvailable,
  hasEnrolledVaultBiometric,
  enrollVaultBiometric,
  getDecoyPinHash,
  setDecoyPinHash,
  clearDecoyPinHash,
  getPrivacyCurtainEnabled,
  setPrivacyCurtainEnabled,
} from '../utils/biometricVault';
import { AlbumPinModal } from './AlbumPinModal';
import type { User, Screenshot, VaultInsightsSummary } from '../types';

interface SettingsViewProps {
  user: User;
  screenshots: Screenshot[];
  onLogout: () => void;
  onRefresh?: () => void;
  onOpenSubscription?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  screenshots,
  onLogout,
  onRefresh,
  onOpenSubscription,
}) => {
  const [isUpgrading, setIsUpgrading] = useState(false);
  const [upgradeNote, setUpgradeNote] = useState<string | null>(null);
  const [isScanningDups, setIsScanningDups] = useState(false);
  const [dupSummary, setDupSummary] = useState<VaultInsightsSummary | null>(null);
  const [isCleaningDups, setIsCleaningDups] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(isFullscreenActive());
  const isNative = isNativePlatform();
  const isPaid = user.subscription_tier === 'basic' || user.subscription_tier === 'pro';
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioEnrolled, setBioEnrolled] = useState(hasEnrolledVaultBiometric(user.id));
  const [bioMessage, setBioMessage] = useState<string | null>(null);
  const [hasDecoyPin, setHasDecoyPin] = useState(Boolean(getDecoyPinHash(user.id)));
  const [isDecoyModalOpen, setIsDecoyModalOpen] = useState(false);
  const [curtainEnabled, setCurtainEnabled] = useState(getPrivacyCurtainEnabled());
  const [intakeStatus, setIntakeStatus] = useState<RecallIntakeStatus | null>(null);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [intakeNote, setIntakeNote] = useState<string | null>(null);

  useEffect(() => {
    isPlatformBiometricAvailable().then(setBioAvailable).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    const loadIntakeStatus = () => {
      recallIntake
        .getStatus()
        .then((s) => {
          if (active) setIntakeStatus(s);
        })
        .catch(() => {});
    };
    loadIntakeStatus();
    window.addEventListener('recall:intake-status-changed', loadIntakeStatus);
    return () => {
      active = false;
      window.removeEventListener('recall:intake-status-changed', loadIntakeStatus);
    };
  }, []);

  const handleToggleAutoUploadShares = async () => {
    if (!isPaid) {
      onOpenSubscription?.();
      return;
    }
    if (!intakeStatus?.supported || intakeBusy) return;
    setIntakeBusy(true);
    setIntakeNote(null);
    try {
      const next = await recallIntake.setAutoUploadShares(!intakeStatus.autoUploadShares);
      setIntakeStatus(next);
      setIntakeNote(
        next.autoUploadShares
          ? 'Shared screenshots now auto-upload & AI-index in 1 tap.'
          : 'Shared screenshots will open in the Upload sheet for review.'
      );
    } catch {
      setIntakeNote('Could not update share upload preference.');
    } finally {
      setIntakeBusy(false);
    }
  };

  const handleToggleScreenshotWatcher = async () => {
    if (!isPaid) {
      onOpenSubscription?.();
      return;
    }
    if (!intakeStatus?.supported || intakeBusy) return;
    setIntakeBusy(true);
    setIntakeNote(null);
    try {
      if (!intakeStatus.watcherEnabled) {
        const perm = await recallIntake.requestMediaPermission();
        setIntakeStatus(perm);
        if (perm.permissionState !== 'granted' && perm.permissionState !== 'limited') {
          setIntakeNote('Media permission denied. Allow Photos access in Android Settings to auto-watch screenshots.');
          return;
        }
        const next = await recallIntake.setWatcherEnabled(true, true);
        setIntakeStatus(next);
        if (next.backgroundEnabled && !next.notificationsGranted) {
          const withNotif = await recallIntake.requestNotificationPermission();
          setIntakeStatus(withNotif);
        }
        setIntakeNote(
          perm.permissionState === 'limited'
            ? 'Watcher enabled with selected photo access. Grant full access for automatic screenshot detection.'
            : 'Auto-Index Watcher active! New screenshots will queue automatically.'
        );
      } else {
        const next = await recallIntake.setWatcherEnabled(false, false);
        setIntakeStatus(next);
        setIntakeNote('Screenshot Watcher paused.');
      }
    } catch {
      setIntakeNote('Failed to update Screenshot Watcher.');
    } finally {
      setIntakeBusy(false);
    }
  };

  const handleToggleBackgroundWatch = async () => {
    if (!isPaid) {
      onOpenSubscription?.();
      return;
    }
    if (!intakeStatus?.supported || !intakeStatus.watcherEnabled || intakeBusy) return;
    setIntakeBusy(true);
    setIntakeNote(null);
    try {
      const nextBg = !intakeStatus.backgroundEnabled;
      const next = await recallIntake.setWatcherEnabled(true, nextBg);
      setIntakeStatus(next);
      if (nextBg && !next.notificationsGranted) {
        const withNotif = await recallIntake.requestNotificationPermission();
        setIntakeStatus(withNotif);
      }
      setIntakeNote(
        nextBg
          ? 'Background JobScheduler enabled (zero-battery OS trigger when screenshots arrive).'
          : 'Background detection paused — RECALL will still detect screenshots whenever you open it.'
      );
    } catch {
      setIntakeNote('Could not update background detection.');
    } finally {
      setIntakeBusy(false);
    }
  };

  const handleScanBackfill = async (hours: number) => {
    if (!isPaid) {
      onOpenSubscription?.();
      return;
    }
    if (!intakeStatus?.supported || intakeBusy) return;
    setIntakeBusy(true);
    setIntakeNote(null);
    try {
      let status = intakeStatus;
      if (status.permissionState !== 'granted' && status.permissionState !== 'limited') {
        status = await recallIntake.requestMediaPermission();
        setIntakeStatus(status);
        if (status.permissionState !== 'granted' && status.permissionState !== 'limited') {
          setIntakeNote('Allow Photos access to import recent screenshots.');
          return;
        }
      }
      const res = await recallIntake.scanRecentScreenshots({ hours, limit: 20 });
      setIntakeStatus(res.status);
      if (res.count > 0) {
        setIntakeNote(`Queued ${res.count} recent screenshot${res.count === 1 ? '' : 's'} — syncing now...`);
        window.dispatchEvent(new CustomEvent('recall:drain-intake'));
      } else {
        setIntakeNote(`No new screenshots found in the last ${hours === 24 ? '24 hours' : '7 days'}.`);
      }
    } catch (err: any) {
      setIntakeNote(err?.message || 'Screenshot scan failed.');
    } finally {
      setIntakeBusy(false);
    }
  };

  const handleClearIntakeQueue = async () => {
    if (!intakeStatus?.supported || intakeBusy) return;
    setIntakeBusy(true);
    try {
      const res = await recallIntake.clearQueuedItems('all');
      setIntakeStatus(res.status);
      setIntakeNote(`Cleared ${res.removed} queued item${res.removed === 1 ? '' : 's'}.`);
    } finally {
      setIntakeBusy(false);
    }
  };

  const pendingIntakeTotal = (intakeStatus?.pendingShareCount || 0) + (intakeStatus?.pendingWatcherCount || 0);

  useEffect(() => {
    const handleStatusChange = () => {
      setIsFullscreen(isFullscreenActive());
    };
    document.addEventListener('fullscreenchange', handleStatusChange);
    window.addEventListener('recall_status_bar_change', handleStatusChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleStatusChange);
      window.removeEventListener('recall_status_bar_change', handleStatusChange);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    const nextState = await toggleStatusBar();
    setIsFullscreen(nextState);
  };

  const handleUpgradeVisionIndex = async () => {
    if (isUpgrading) return;
    setIsUpgrading(true);
    setUpgradeNote(null);
    try {
      const res = await api.reanalyzeBatch();
      setUpgradeNote(res.message);
      onRefresh?.();
    } catch (err: any) {
      setUpgradeNote(err.message || 'Vision index upgrade failed.');
    } finally {
      setIsUpgrading(false);
    }
  };

  const handleScanDuplicates = async () => {
    if (isScanningDups) return;
    setIsScanningDups(true);
    try {
      const res = await api.getVaultInsights();
      setDupSummary(res);
    } catch (err) {
      console.error('Duplicate scan failed:', err);
    } finally {
      setIsScanningDups(false);
    }
  };

  const handleDeleteDuplicates = async () => {
    if (!dupSummary || dupSummary.duplicate_groups.length === 0 || isCleaningDups) return;
    setIsCleaningDups(true);
    try {
      const ids = dupSummary.duplicate_groups.flatMap((g) => g.duplicates.map((d) => d.id));
      await api.cleanDuplicates(ids);
      const res = await api.getVaultInsights();
      setDupSummary(res);
      onRefresh?.();
    } catch (err) {
      console.error('Clean duplicates failed:', err);
    } finally {
      setIsCleaningDups(false);
    }
  };
  const readyCount = screenshots.filter((s) => s.processing_status === 'ready').length;

  return (
    <div className="mx-auto w-full max-w-md px-4 pt-2 pb-36 space-y-4">
      {/* 1. User Profile Card */}
      <div className="liquid-glass-card flex items-center gap-3.5 rounded-[22px] p-4.5">
        {user.avatar_url ? (
          <img
            src={user.avatar_url}
            alt={user.name}
            className="h-13 w-13 shrink-0 rounded-[18px] object-cover border border-white shadow-2xs"
          />
        ) : (
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-[18px] liquid-icon-pod text-slate-700">
            <UserIcon className="h-6 w-6 stroke-[2]" />
          </div>
        )}
        <div className="flex-1 overflow-hidden">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-bold text-[#172B4D] truncate tracking-tight">{user.name}</h2>
            {(user.google_id || user.email.includes('@gmail.com')) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[9.5px] font-bold text-[#3478F6] border border-blue-100">
                <svg className="h-2.5 w-2.5" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                </svg>
                <span>Google</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 font-medium truncate mt-0.5">{user.email}</p>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-700 font-semibold">
            <CheckCircle2 className="h-3.5 w-3.5 stroke-[2.2]" />
            <span>Encrypted Session Active</span>
          </div>
        </div>
      </div>

      {/* 2. Membership & Subscription Plan Card */}
      <div className="liquid-glass-card rounded-[22px] p-4.5 space-y-3.5 relative overflow-hidden">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            {user.subscription_tier === 'pro' ? (
              <Crown className="h-4.5 w-4.5 text-amber-500 fill-amber-400 stroke-[2]" />
            ) : user.subscription_tier === 'basic' ? (
              <Zap className="h-4.5 w-4.5 text-blue-600 fill-blue-500 stroke-[2]" />
            ) : (
              <Layers className="h-4.5 w-4.5 text-[#3478F6] stroke-[2]" />
            )}
            <span>Membership Plan</span>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-black tracking-wide ${
              user.subscription_status === 'trialing'
                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                : user.subscription_tier === 'pro'
                ? 'bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-900 shadow-2xs'
                : user.subscription_tier === 'basic'
                ? 'bg-blue-100 text-blue-800 border border-blue-300'
                : 'bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            {user.subscription_status === 'trialing'
              ? '7-DAY TRIAL'
              : user.subscription_tier === 'pro'
              ? 'RECALL PRO'
              : user.subscription_tier === 'basic'
              ? 'RECALL BASIC'
              : 'FREE TIER'}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 font-medium">Vault Storage Limit</span>
            <span className="font-bold text-[#172B4D]">
              {user.subscription_tier === 'pro'
                ? 'Unlimited'
                : user.subscription_tier === 'basic'
                ? `${screenshots.length} / 500 used`
                : `${screenshots.length} / 50 used`}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/60">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                user.subscription_tier === 'pro'
                  ? 'bg-gradient-to-r from-amber-400 to-yellow-300 w-full'
                  : user.subscription_tier === 'basic'
                  ? 'bg-gradient-to-r from-blue-400 to-indigo-500'
                  : screenshots.length >= 45
                  ? 'bg-red-500'
                  : 'bg-[#3478F6]'
              }`}
              style={{
                width:
                  user.subscription_tier === 'pro'
                    ? '100%'
                    : user.subscription_tier === 'basic'
                    ? `${Math.min(100, (screenshots.length / 500) * 100)}%`
                    : `${Math.min(100, (screenshots.length / 50) * 100)}%`,
              }}
            />
          </div>
        </div>

        {user.subscription_tier === 'pro' || user.subscription_tier === 'basic' ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-500">
                {user.subscription_status === 'trialing'
                  ? '7-Day Free Trial active (₹0 today)'
                  : user.subscription_plan === 'pro_annual'
                  ? 'Pro Annual (₹700/yr)'
                  : user.subscription_plan === 'pro_monthly'
                  ? 'Pro Monthly (₹77/mo)'
                  : user.subscription_plan === 'basic_annual'
                  ? 'Basic Annual (₹349/yr)'
                  : 'Basic Monthly (₹39/mo)'}
              </span>
              <button
                type="button"
                onClick={onOpenSubscription}
                className="text-xs font-bold text-[#3478F6] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>
                  {user.subscription_tier === 'basic'
                    ? 'Upgrade to Pro'
                    : user.subscription_status === 'trialing'
                    ? 'Manage Autopay'
                    : 'Manage Perks'}
                </span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            {user.next_billing_at && user.subscription_status !== 'canceled' && (
              <p className="text-[10.5px] text-slate-400">
                Next automated deduction:{' '}
                <span className="font-semibold text-slate-600">
                  {new Date(user.next_billing_at).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>{' '}
                via {user.autopay_method || 'Autopay'}
              </p>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenSubscription}
            className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 px-4 text-xs font-bold text-white shadow-md shadow-amber-500/20 active:scale-[0.98] transition-transform cursor-pointer"
            style={{
              background: 'linear-gradient(135deg, #172B4D 0%, #3478F6 50%, #F59E0B 100%)',
            }}
          >
            <Crown className="h-3.5 w-3.5 text-amber-300" />
            <span>Upgrade to Basic (₹39) or Pro (₹77)</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* 2. Library Storage Summary (No nested boxes) */}
      <div className="liquid-glass-card rounded-[22px] p-4.5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
          <Database className="h-4 w-4 text-[#3478F6] stroke-[2]" />
          <span>Library Storage</span>
        </div>

        <div className="grid grid-cols-2 gap-4 text-center pt-1">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">Screenshots</span>
            <p className="mt-1 font-mono text-2xl font-bold text-[#172B4D] leading-none">{screenshots.length}</p>
          </div>
          <div>
            <span className="text-[11px] font-medium text-slate-400 block uppercase tracking-wider">Indexed</span>
            <p className="mt-1 font-mono text-2xl font-bold text-[#3478F6] leading-none">{readyCount}</p>
          </div>
        </div>
      </div>

      {/* 3. Security & Isolation Inset Group (No nested boxes) */}
      <div className="liquid-glass-card rounded-[22px] p-4.5 space-y-3.5">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
          <Shield className="h-4 w-4 text-emerald-700 stroke-[2]" />
          <span>Security & Privacy Architecture</span>
        </div>

        <div className="space-y-3.5 text-xs">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] liquid-icon-pod text-slate-600 mt-0.5">
              <Lock className="h-3.5 w-3.5 stroke-[2]" />
            </div>
            <div>
              <p className="font-bold text-slate-800 leading-snug">Isolated Tenant Architecture</p>
              <p className="text-[11.5px] text-slate-500 leading-relaxed mt-0.5 font-normal">
                Your images, OCR text, and relational data are scoped strictly by your user ID.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] liquid-icon-pod text-emerald-700 mt-0.5">
              <Shield className="h-3.5 w-3.5 stroke-[2]" />
            </div>
            <div>
              <p className="font-bold text-slate-800 leading-snug">Zero AI Model Training</p>
              <p className="text-[11.5px] text-slate-500 leading-relaxed mt-0.5 font-normal">
                Screenshots are indexed for your personal search only. Data is never used to train public models.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] liquid-icon-pod text-purple-700 mt-0.5">
              <Database className="h-3.5 w-3.5 stroke-[2]" />
            </div>
            <div>
              <p className="font-bold text-slate-800 leading-snug">Cascading Deletion</p>
              <p className="text-[11.5px] text-slate-500 leading-relaxed mt-0.5 font-normal">
                Deleting a screenshot immediately purges the disk file, OCR text, chat nodes, and vector indices.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Paid Vault Security Controls (Biometrics, Decoy PIN, App-Switch Curtain) */}
      <div className="liquid-glass-card rounded-[22px] p-4.5 space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
            <KeyRound className="h-4 w-4 text-[#3478F6] stroke-[2]" />
            <span>Paid Vault Security Shield</span>
          </div>
          {!isPaid && (
            <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[9px] font-black uppercase text-white">
              PAID
            </span>
          )}
        </div>

        <div className="space-y-2.5 text-xs">
          {/* App-Switch Privacy Curtain */}
          <div className="flex items-center justify-between gap-3 rounded-[16px] bg-white/75 border border-white px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <EyeOff className="h-4 w-4 text-[#3478F6] shrink-0" />
              <div className="min-w-0">
                <p className="font-bold text-[#172B4D] truncate">App-Switch Privacy Curtain</p>
                <p className="text-[10.5px] text-slate-500 truncate">
                  Blur vault & auto-lock secrets when leaving app
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!isPaid) {
                  onOpenSubscription?.();
                  return;
                }
                const next = !curtainEnabled;
                setCurtainEnabled(next);
                setPrivacyCurtainEnabled(next);
                window.dispatchEvent(new CustomEvent('recall:curtain-pref', { detail: next }));
              }}
              className={`shrink-0 rounded-full px-3 py-1 text-[10.5px] font-bold transition-all cursor-pointer ${
                isPaid && curtainEnabled
                  ? 'bg-[#3478F6] text-white'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {isPaid && curtainEnabled ? 'On' : 'Off'}
            </button>
          </div>

          {/* Decoy PIN */}
          <div className="flex items-center justify-between gap-3 rounded-[16px] bg-white/75 border border-white px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Lock className="h-4 w-4 text-amber-600 shrink-0" />
              <div className="min-w-0">
                <p className="font-bold text-[#172B4D] truncate">Decoy 4-Digit PIN</p>
                <p className="text-[10.5px] text-slate-500 truncate">
                  {hasDecoyPin ? 'Active: opens empty decoy album silently' : 'Opens harmless decoy vault when entered'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {hasDecoyPin && isPaid && (
                <button
                  type="button"
                  onClick={() => {
                    clearDecoyPinHash(user.id);
                    setHasDecoyPin(false);
                  }}
                  className="rounded-full bg-rose-50 px-2.5 py-1 text-[10.5px] font-bold text-rose-600 border border-rose-200 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (!isPaid) {
                    onOpenSubscription?.();
                    return;
                  }
                  setIsDecoyModalOpen(true);
                }}
                className="rounded-full liquid-glass-pill px-3 py-1 text-[10.5px] font-bold text-[#3478F6] cursor-pointer"
              >
                {hasDecoyPin ? 'Change' : 'Set PIN'}
              </button>
            </div>
          </div>

          {/* Hardware Biometric Unlock */}
          <div className="flex items-center justify-between gap-3 rounded-[16px] bg-white/75 border border-white px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Fingerprint className="h-4 w-4 text-emerald-600 shrink-0" />
              <div className="min-w-0">
                <p className="font-bold text-[#172B4D] truncate">Biometric Album Key</p>
                <p className="text-[10.5px] text-slate-500 truncate">
                  {bioEnrolled
                    ? 'Device passkey / fingerprint enrolled'
                    : bioAvailable
                    ? 'Use device fingerprint / face on locked albums'
                    : 'Not supported in this web view (PIN fallback active)'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                if (!isPaid) {
                  onOpenSubscription?.();
                  return;
                }
                setBioMessage(null);
                try {
                  const ok = await enrollVaultBiometric(user.id, user.name || 'Recall Vault');
                  setBioEnrolled(ok);
                  setBioMessage(ok ? 'Biometric hardware passkey linked!' : 'Hardware biometrics unavailable on this browser.');
                } catch {
                  setBioMessage('Biometric enrollment cancelled.');
                }
              }}
              className="shrink-0 rounded-full liquid-glass-pill px-3 py-1 text-[10.5px] font-bold text-[#172B4D] cursor-pointer"
            >
              {bioEnrolled ? 'Re-link' : 'Enable'}
            </button>
          </div>
          {bioMessage && (
            <p className="text-[10.5px] font-semibold text-[#3478F6] px-1">{bioMessage}</p>
          )}
        </div>
      </div>

      <AlbumPinModal
        isOpen={isDecoyModalOpen}
        mode="set"
        albumTitle="Decoy Safe Mode"
        userId={user.id}
        onSuccess={(pinHash) => {
          if (pinHash) {
            setDecoyPinHash(pinHash, user.id);
            setHasDecoyPin(true);
          }
          setIsDecoyModalOpen(false);
        }}
        onClose={() => setIsDecoyModalOpen(false)}
      />

      {/* Share-to-Recall & Auto-Index Screenshot Watcher */}
      <div className="liquid-glass-card rounded-[22px] p-4.5 space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
            <Share2 className="h-4 w-4 text-[#3478F6] stroke-[2]" />
            <span>Share-to-Recall & Auto-Index</span>
          </div>
          {!isPaid ? (
            <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[9px] font-black uppercase text-white">
              PAID
            </span>
          ) : intakeStatus?.supported && intakeStatus.watcherEnabled ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 border border-emerald-500/25 px-2 py-0.5 text-[9.5px] font-extrabold text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Watching
            </span>
          ) : null}
        </div>

        <div className="space-y-2.5 text-xs">
          {/* 1-Tap Share Auto-Upload */}
          <div className="flex items-center justify-between gap-3 rounded-[16px] bg-white/75 border border-white px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Share2 className="h-4 w-4 text-[#3478F6] shrink-0" />
              <div className="min-w-0">
                <p className="font-bold text-[#172B4D] truncate">1-Tap Share Auto-Upload</p>
                <p className="text-[10.5px] text-slate-500 leading-tight">
                  Share from WhatsApp, Instagram, or BGMI to index immediately
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={intakeBusy || (isPaid && !intakeStatus?.supported)}
              onClick={handleToggleAutoUploadShares}
              className={`shrink-0 rounded-full px-3 py-1 text-[10.5px] font-bold transition-all cursor-pointer disabled:opacity-50 ${
                isPaid && intakeStatus?.supported && intakeStatus.autoUploadShares
                  ? 'bg-[#3478F6] text-white'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {!isPaid ? 'Pro' : !intakeStatus?.supported ? 'App' : intakeStatus.autoUploadShares ? 'Auto' : 'Review'}
            </button>
          </div>

          {/* Live Screenshot Watcher */}
          <div className="flex items-center justify-between gap-3 rounded-[16px] bg-white/75 border border-white px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <ScanSearch className="h-4 w-4 text-emerald-600 shrink-0" />
              <div className="min-w-0">
                <p className="font-bold text-[#172B4D] truncate">Auto-Index New Screenshots</p>
                <p className="text-[10.5px] text-slate-500 leading-tight">
                  {intakeStatus?.supported
                    ? intakeStatus.permissionState === 'limited'
                      ? 'Limited photo access — full access recommended'
                      : 'Only scans Screenshots folder (skips camera photos)'
                    : 'Runs natively inside the RECALL Android app'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={intakeBusy || (isPaid && !intakeStatus?.supported)}
              onClick={handleToggleScreenshotWatcher}
              className={`shrink-0 rounded-full px-3 py-1 text-[10.5px] font-bold transition-all cursor-pointer disabled:opacity-50 ${
                isPaid && intakeStatus?.supported && intakeStatus.watcherEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {!isPaid ? 'Pro' : !intakeStatus?.supported ? 'App' : intakeStatus.watcherEnabled ? 'On' : 'Off'}
            </button>
          </div>

          {/* Background Detection (JobScheduler) */}
          {intakeStatus?.supported && intakeStatus.watcherEnabled && (
            <div className="flex items-center justify-between gap-3 rounded-[16px] bg-white/75 border border-white px-3 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <BellRing className="h-4 w-4 text-amber-600 shrink-0" />
                <div className="min-w-0">
                  <p className="font-bold text-[#172B4D] truncate">Background Detection</p>
                  <p className="text-[10.5px] text-slate-500 leading-tight">
                    Zero-battery Android trigger queues screenshots even when closed
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={intakeBusy}
                onClick={handleToggleBackgroundWatch}
                className={`shrink-0 rounded-full px-3 py-1 text-[10.5px] font-bold transition-all cursor-pointer disabled:opacity-50 ${
                  intakeStatus.backgroundEnabled
                    ? 'bg-amber-500 text-white'
                    : 'bg-slate-200/80 text-slate-600'
                }`}
              >
                {intakeStatus.backgroundEnabled ? 'On' : 'Off'}
              </button>
            </div>
          )}

          {/* One-Tap Recent Backfill Actions on Native Android */}
          {intakeStatus?.supported && isPaid && (
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                disabled={intakeBusy}
                onClick={() => handleScanBackfill(24)}
                className="flex h-9 items-center justify-center gap-1.5 rounded-full liquid-glass-pill text-[11px] font-semibold text-[#172B4D] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                <History className="h-3.5 w-3.5 text-[#3478F6]" />
                <span>Scan Last 24h</span>
              </button>
              <button
                type="button"
                disabled={intakeBusy}
                onClick={() => handleScanBackfill(168)}
                className="flex h-9 items-center justify-center gap-1.5 rounded-full liquid-glass-pill text-[11px] font-semibold text-[#172B4D] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                <ScanSearch className="h-3.5 w-3.5 text-[#3478F6]" />
                <span>Scan Last 7d</span>
              </button>
            </div>
          )}

          {/* Pending Queue Bar */}
          {intakeStatus?.supported && pendingIntakeTotal > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-[14px] bg-blue-50/85 border border-blue-200/70 px-3 py-2">
              <span className="text-[11px] font-bold text-[#172B4D]">
                {pendingIntakeTotal} queued for sync
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={intakeBusy}
                  onClick={() => window.dispatchEvent(new CustomEvent('recall:drain-intake'))}
                  className="rounded-full bg-[#3478F6] px-2.5 py-1 text-[10px] font-bold text-white active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  Sync Now
                </button>
                <button
                  type="button"
                  disabled={intakeBusy}
                  onClick={handleClearIntakeQueue}
                  className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-rose-600 border border-rose-200 active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {intakeStatus?.supported && (intakeStatus.totalAutoQueued > 0 || intakeStatus.lastScanAt) && (
            <div className="flex items-center justify-between px-1 text-[10px] text-slate-400 font-medium">
              <span>Auto-detected: {intakeStatus.totalAutoQueued}</span>
              {intakeStatus.lastScanAt && (
                <span>
                  Last check:{' '}
                  {new Date(intakeStatus.lastScanAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </div>
          )}

          {intakeNote && (
            <p className="text-[10.5px] font-semibold text-[#3478F6] px-1 leading-snug">{intakeNote}</p>
          )}

          {!intakeStatus?.supported && (
            <p className="text-[10.5px] text-slate-400 px-1 leading-relaxed">
              Install the RECALL Android app for 1-tap Share Sheet capture and automatic screenshot watching.
            </p>
          )}
        </div>
      </div>

      {/* Vision Index Upgrade Card */}
      <div className="liquid-glass-card rounded-[24px] p-4 space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px] liquid-icon-pod text-[#3478F6]">
            <Cpu className="h-4.5 w-4.5 stroke-[2.2]" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[#172B4D]">Upgrade Visual Search Index</p>
            <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5 font-normal">
              Re-analyze existing photos and screenshots so older uploads detect people, clothing colors, and objects.
            </p>
          </div>
        </div>

        {upgradeNote && (
          <div className="rounded-[14px] bg-blue-50/80 border border-blue-100 px-3 py-2 text-[11px] font-medium text-[#172B4D]">
            {upgradeNote}
          </div>
        )}

        <button
          type="button"
          onClick={handleUpgradeVisionIndex}
          disabled={isUpgrading || screenshots.length === 0}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-full liquid-glass-pill text-xs font-semibold text-[#3478F6] disabled:opacity-50 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
        >
          {isUpgrading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Upgrading Vision Index...</span>
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5 stroke-[2.2]" />
              <span>Re-analyze Existing Library ({screenshots.length})</span>
            </>
          )}
        </button>
      </div>

      {/* Near-Duplicate Cleanup Radar Card */}
      <div className="liquid-glass-card rounded-[24px] p-4 space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px] liquid-icon-pod text-amber-600">
            <CopyCheck className="h-4.5 w-4.5 stroke-[2.2]" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[#172B4D]">Duplicate Screenshot Radar</p>
            <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5 font-normal">
              Find identical or near-duplicate burst screenshots using vector & size matching so your gallery stays clean.
            </p>
          </div>
        </div>

        {dupSummary && (
          <div className="rounded-[14px] bg-white/80 border border-white p-3 space-y-2 text-[11px]">
            {dupSummary.duplicate_count === 0 ? (
              <div className="flex items-center gap-2 text-emerald-700 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Your vault has zero near-duplicate screenshots.</span>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-800">
                    Found {dupSummary.duplicate_count} duplicate{dupSummary.duplicate_count === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    onClick={handleDeleteDuplicates}
                    disabled={isCleaningDups}
                    className="inline-flex items-center gap-1 rounded-full bg-rose-500 text-white px-2.5 py-1 text-[10px] font-bold active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{isCleaningDups ? 'Removing...' : 'Clean All'}</span>
                  </button>
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {dupSummary.duplicate_groups.map((grp) =>
                    grp.duplicates.map((d) => (
                      <p key={d.id} className="text-[10.5px] text-slate-600 truncate">
                        • {d.original_filename} ({d.reason})
                      </p>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={handleScanDuplicates}
          disabled={isScanningDups || screenshots.length < 2}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-full liquid-glass-pill text-xs font-semibold text-slate-700 disabled:opacity-50 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
        >
          {isScanningDups ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3478F6]" />
              <span>Scanning Vault...</span>
            </>
          ) : (
            <span>Scan for Near-Duplicates</span>
          )}
        </button>
      </div>

      {/* 4. Immersive Fullscreen / Status Bar Display Card */}
      <div className="liquid-glass-card rounded-[24px] p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px] liquid-icon-pod text-[#3478F6]">
              {isFullscreen ? (
                <Minimize2 className="h-4.5 w-4.5 stroke-[2.2]" />
              ) : (
                <Smartphone className="h-4.5 w-4.5 stroke-[2.2]" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-[#172B4D]">
                {isNative ? 'Hide Mobile Status Bar' : 'Immersive Fullscreen Mode'}
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5 font-normal">
                {isNative
                  ? 'Hide the clock, battery, and network bar for a distraction-free, full-bleed screen experience.'
                  : 'Hide browser address bars and system headers for an uninterrupted edge-to-edge web experience.'}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleToggleFullscreen}
          className={`flex h-10 w-full items-center justify-center gap-2 rounded-full text-xs font-semibold active:scale-[0.98] transition-all cursor-pointer shadow-xs ${
            isFullscreen
              ? 'bg-[#3478F6] text-white'
              : 'liquid-glass-pill text-[#3478F6]'
          }`}
        >
          {isFullscreen ? (
            <>
              <Minimize2 className="h-3.5 w-3.5 stroke-[2.2]" />
              <span>{isNative ? 'Show Mobile Status Bar' : 'Exit Fullscreen'}</span>
            </>
          ) : (
            <>
              <Maximize2 className="h-3.5 w-3.5 stroke-[2.2]" />
              <span>{isNative ? 'Hide Status Bar (Immersive Mode)' : 'Enter Fullscreen Mode'}</span>
            </>
          )}
        </button>

        {!isNative && (
          <p className="text-[10px] text-slate-400 text-center leading-normal">
            Tip: You can also tap "Add to Home Screen" in your browser menu to run Recall without browser bars.
          </p>
        )}
      </div>

      {/* 5. Sign Out Button */}
      <button
        type="button"
        onClick={onLogout}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-full liquid-glass-pill border-rose-200 text-xs font-semibold text-rose-600 active:bg-rose-50 active:scale-[0.98] transition-all cursor-pointer shadow-xs"
      >
        <LogOut className="h-4 w-4 stroke-[2]" />
        <span>Sign Out</span>
      </button>

      <div className="text-center pt-2 text-[11px] text-slate-400 font-mono">
        RECALL for iOS & Web • v1.0.0
      </div>
    </div>
  );
};
