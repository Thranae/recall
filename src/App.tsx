import React, { Suspense, lazy, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { App as CapApp } from '@capacitor/app';
import { AuthView } from './components/AuthView';
import { TopHeader } from './components/TopHeader';
import { BottomNav, type TabType } from './components/BottomNav';
import { LibraryView } from './components/LibraryView';
import { SplashScreen } from './components/SplashScreen';
import { SignOutTransition } from './components/SignOutTransition';
import { IntakeStatusPill, type IntakeBannerState } from './components/IntakeStatusPill';
import { recallIntake } from './plugins/recallIntake';
import { api } from './services/api';
import { backHandler, useBackButton } from './utils/backHandler';
import { getPrivacyCurtainEnabled } from './utils/biometricVault';
import type { User, Screenshot, SearchResponse, SearchResultItem } from './types';
import { Loader2, Shield } from 'lucide-react';

const SafeShareViewer = lazy(() =>
  import('./components/SafeShareViewer').then((m) => ({ default: m.SafeShareViewer }))
);
const SearchView = lazy(() =>
  import('./components/SearchView').then((m) => ({ default: m.SearchView }))
);
const AlbumsView = lazy(() =>
  import('./components/AlbumsView').then((m) => ({ default: m.AlbumsView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ScreenshotDetailSheet = lazy(() =>
  import('./components/ScreenshotDetailSheet').then((m) => ({ default: m.ScreenshotDetailSheet }))
);
const UploadSheet = lazy(() =>
  import('./components/UploadSheet').then((m) => ({ default: m.UploadSheet }))
);
const SubscriptionView = lazy(() =>
  import('./components/SubscriptionView').then((m) => ({ default: m.SubscriptionView }))
);

const TabLoadingFallback: React.FC = () => (
  <div className="flex min-h-[45vh] items-center justify-center">
    <Loader2 className="h-6 w-6 animate-spin text-[#3478F6]/80" />
  </div>
);

const haveScreenshotsChanged = (prev: Screenshot[], next: Screenshot[]): boolean => {
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.processing_status !== b.processing_status ||
      a.category !== b.category ||
      a.original_filename !== b.original_filename ||
      a.updated_at !== b.updated_at ||
      a.processing_error !== b.processing_error ||
      a.ocr_text !== b.ocr_text ||
      a.visual_description !== b.visual_description
    ) {
      return true;
    }
  }
  return false;
};

export const App: React.FC = () => {
  // Handle public Self-Destruct Safe Share links (/share/:token) cleanly without requiring login
  const publicShareToken =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/share/')
      ? window.location.pathname.replace(/^\/share\//, '').split('/')[0]
      : null;

  if (publicShareToken) {
    return (
      <Suspense fallback={<TabLoadingFallback />}>
        <SafeShareViewer token={publicShareToken} />
      </Suspense>
    );
  }

  return <RecallMainApp />;
};

const RecallMainApp: React.FC = () => {
  const [showSplash, setShowSplash] = useState(true);
  const [splashVariant, setSplashVariant] = useState<'launch' | 'login'>('launch');
  const [splashRunId, setSplashRunId] = useState(0);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [sharedIntakeFiles, setSharedIntakeFiles] = useState<File[]>([]);
  const [isPrivacyCurtainActive, setIsPrivacyCurtainActive] = useState(false);
  const [intakeBanner, setIntakeBanner] = useState<IntakeBannerState | null>(null);
  const intakeDrainingRef = useRef(false);
  const intakeDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Active Mobile Tab
  const [currentTab, setCurrentTab] = useState<TabType>('library');

  // Library State
  const [screenshots, setScreenshots] = useState<Screenshot[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [libraryFilterQuery, setLibraryFilterQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [hasActiveUndo, setHasActiveUndo] = useState(false);

  // Search State
  const [query, setQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState('all');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Modals / Sheets
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [selectedScreenshotId, setSelectedScreenshotId] = useState<string | null>(null);
  const [selectedSearchResult, setSelectedSearchResult] = useState<SearchResultItem | undefined>(undefined);
  const [isLibraryModalOpen, setIsLibraryModalOpen] = useState(false);
  const [isAlbumsModalOpen, setIsAlbumsModalOpen] = useState(false);
  const [isSubscriptionOpen, setIsSubscriptionOpen] = useState(false);

  const isAnyModalActive = isLibraryModalOpen || isAlbumsModalOpen || Boolean(selectedScreenshotId) || isUploadOpen || isSubscriptionOpen;

  // Back Button Navigation Management
  const [exitToast, setExitToast] = useState<string | null>(null);

  useEffect(() => {
    backHandler.setExitToastCallback(setExitToast);
  }, []);

  useBackButton(
    'app-screenshot-detail',
    80,
    () => {
      setSelectedScreenshotId(null);
      setSelectedSearchResult(undefined);
      return true;
    },
    Boolean(selectedScreenshotId)
  );

  useBackButton(
    'app-subscription-modal',
    60,
    () => {
      setIsSubscriptionOpen(false);
      return true;
    },
    isSubscriptionOpen
  );

  useBackButton(
    'app-upload-sheet',
    40,
    () => {
      setIsUploadOpen(false);
      return true;
    },
    isUploadOpen
  );

  useBackButton(
    'app-tab-navigation',
    10,
    () => {
      if (currentTab !== 'library') {
        setCurrentTab('library');
        return true;
      }
      return false;
    },
    currentTab !== 'library'
  );

  // Check existing session on launch & listen for auth invalidation
  useEffect(() => {
    if (typeof window !== 'undefined') {
      if ('scrollRestoration' in window.history) {
        window.history.scrollRestoration = 'manual';
      }
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }

    const handleUnauthorized = () => {
      setUser(null);
      setScreenshots([]);
      setSearchResults(null);
      setSelectedScreenshotId(null);
    };

    window.addEventListener('recall:unauthorized', handleUnauthorized);

    api
      .getCurrentUser()
      .then((u) => {
        if (u) setUser(u);
      })
      .catch(() => {})
      .finally(() => {
        setIsInitializing(false);
      });

    return () => {
      window.removeEventListener('recall:unauthorized', handleUnauthorized);
    };
  }, []);

  // Instantly reset scroll to top whenever switching modules
  useLayoutEffect(() => {
    const resetScrollToTop = () => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    };

    resetScrollToTop();

    // Additional raf guarantees mobile browsers (Chromium/WebKit) do not restore stale scroll after DOM layout
    const rafId = requestAnimationFrame(resetScrollToTop);
    return () => cancelAnimationFrame(rafId);
  }, [currentTab]);

  // Fetch screenshots (Always fetch full library so category chip counts and tabs remain 100% accurate)
  const fetchScreenshots = useCallback(async (options?: { silent?: boolean }) => {
    if (!user) return;
    const isSilent = options?.silent === true;
    if (!isSilent) {
      setIsRefreshing(true);
    }
    try {
      const res = isSilent
        ? await api.getScreenshots()
        : (await Promise.all([
            api.getScreenshots(),
            new Promise((resolve) => setTimeout(resolve, 420)),
          ]))[0];
      setScreenshots((prev) => (haveScreenshotsChanged(prev, res.screenshots) ? res.screenshots : prev));
    } catch (err) {
      console.error('Failed to fetch screenshots:', err);
    } finally {
      if (!isSilent) {
        setIsRefreshing(false);
      }
    }
  }, [user]);

  const handleManualRefresh = useCallback(() => {
    void fetchScreenshots();
  }, [fetchScreenshots]);

  // Pre-warm primary sheet chunks during idle time once signed in
  useEffect(() => {
    if (!user || showSplash) return;
    const warm = () => {
      void import('./components/ScreenshotDetailSheet');
      void import('./components/UploadSheet');
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const idleId = (window as any).requestIdleCallback(warm, { timeout: 1500 });
      return () => (window as any).cancelIdleCallback?.(idleId);
    }
    const timer = setTimeout(warm, 700);
    return () => clearTimeout(timer);
  }, [user, showSplash]);

  useEffect(() => {
    if (user) {
      fetchScreenshots();
    } else {
      setScreenshots([]);
    }
  }, [user, fetchScreenshots]);

  // Fast background AI indexing loop while newly uploaded items are queued or processing
  useEffect(() => {
    const hasPending = screenshots.some(
      (s) => s.processing_status === 'queued' || s.processing_status === 'processing'
    );
    if (!hasPending || !user) return;

    let cancelled = false;
    let isTicking = false;

    const drainNext = async () => {
      if (cancelled || isTicking) return;
      isTicking = true;
      try {
        while (!cancelled) {
          const res = await api.processPendingScreenshots();
          if (cancelled) break;
          await fetchScreenshots({ silent: true });
          if (!res.processed) break;
        }
      } catch {
        if (!cancelled) {
          api
            .getScreenshots()
            .then((res) => {
              if (!cancelled) {
                setScreenshots((prev) =>
                  haveScreenshotsChanged(prev, res.screenshots) ? res.screenshots : prev
                );
              }
            })
            .catch(() => {});
        }
      } finally {
        isTicking = false;
      }
    };

    void drainNext();
    const interval = setInterval(() => {
      void drainNext();
    }, 1800);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [screenshots, user, fetchScreenshots]);

  // Execute Search
  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!query.trim()) {
      setSearchResults(null);
      setSearchError(null);
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    try {
      const res = await api.search(query, searchCategory);
      setSearchResults(res);
      setSearchError(null);
    } catch (err: any) {
      console.warn('Search failed:', err);
      setSearchError(err?.message || 'Search request failed. Please check connectivity.');
      setSearchResults({
        query,
        parsed_intent: {
          is_conversation_sequence: false,
          is_game_stat_query: false,
          is_visual_query: false,
        },
        total_results: 0,
        results: [],
      });
    } finally {
      setIsSearching(false);
    }
  };

  // Debounced live search when query or searchCategory updates
  useEffect(() => {
    if (!query.trim()) {
      setSearchResults(null);
      setSearchError(null);
      return;
    }

    const timer = setTimeout(() => {
      handleSearch();
    }, 400);

    return () => clearTimeout(timer);
  }, [query, searchCategory]);

  // Auto-retry search when reconnecting to network
  useEffect(() => {
    const handleOnline = () => {
      if (searchError && query.trim()) {
        handleSearch();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [searchError, query]);

  const handleClearSearch = () => {
    setQuery('');
    setSearchResults(null);
    setSearchError(null);
  };

  const handleOpenDetail = (id: string, searchItem?: SearchResultItem) => {
    setSelectedScreenshotId(id);
    setSelectedSearchResult(searchItem);
  };

  const resetWorkspaceState = useCallback(() => {
    setCurrentTab('library');
    setSelectedCategory('all');
    setLibraryFilterQuery('');
    setQuery('');
    setSearchCategory('all');
    setSearchResults(null);
    setIsUploadOpen(false);
    setSelectedScreenshotId(null);
    setSelectedSearchResult(undefined);
    window.scrollTo({ top: 0 });
  }, []);

  const handleAuthSuccess = (authenticatedUser: User) => {
    resetWorkspaceState();
    setUser(authenticatedUser);
    setSplashVariant('login');
    setSplashRunId((n) => n + 1);
    setShowSplash(true);
  };

  const completeLogoutReset = useCallback(() => {
    api.logout();
    setUser(null);
    setScreenshots([]);
    resetWorkspaceState();
  }, [resetWorkspaceState]);

  const handleLogout = () => {
    if (isSigningOut) return;
    setShowSplash(false);
    setIsSigningOut(true);
  };

  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
  }, []);

  const processingCount = screenshots.filter(
    (s) => s.processing_status === 'queued' || s.processing_status === 'processing'
  ).length;
  const isPaid = user?.subscription_tier === 'basic' || user?.subscription_tier === 'pro';

  // Paid App-Switch Privacy Curtain & Android Share-Sheet Intake
  useEffect(() => {
    const updateCurtain = () => {
      const enabled = getPrivacyCurtainEnabled();
      setIsPrivacyCurtainActive(Boolean(user && isPaid && enabled && document.hidden));
    };
    const handleBlur = () => {
      if (user && isPaid && getPrivacyCurtainEnabled()) setIsPrivacyCurtainActive(true);
    };
    const handleFocus = () => {
      setIsPrivacyCurtainActive(false);
    };
    document.addEventListener('visibilitychange', updateCurtain);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', updateCurtain);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
    };
  }, [user, isPaid]);

  const scheduleIntakeDismiss = useCallback((delayMs = 3400) => {
    if (intakeDismissTimerRef.current) {
      clearTimeout(intakeDismissTimerRef.current);
    }
    intakeDismissTimerRef.current = setTimeout(() => {
      setIntakeBanner(null);
      intakeDismissTimerRef.current = null;
    }, delayMs);
  }, []);

  const notifyIntakeStatusChanged = useCallback(() => {
    window.dispatchEvent(new CustomEvent('recall:intake-status-changed'));
  }, []);

  const drainNativeIntakeQueue = useCallback(async (options?: { openPaywallIfFree?: boolean }) => {
    if (!user || !recallIntake.isSupported() || intakeDrainingRef.current) return;

    const queue = await recallIntake.getPendingQueue();
    if (queue.length === 0) {
      notifyIntakeStatusChanged();
      return;
    }

    const shareItems = queue.filter((q) => q.source === 'share');
    const watcherItems = queue.filter((q) => q.source === 'watcher');
    const primarySource = shareItems.length > 0 ? 'share' : 'watcher';

    if (!isPaid) {
      setIntakeBanner({
        phase: 'upgrade_required',
        source: primarySource,
        current: 0,
        total: queue.length,
        message: `${queue.length} screenshot${queue.length === 1 ? '' : 's'} queued. Upgrade to Basic or Pro to auto-save.`,
      });
      if (options?.openPaywallIfFree && shareItems.length > 0) {
        setIsSubscriptionOpen(true);
      }
      notifyIntakeStatusChanged();
      return;
    }

    const status = await recallIntake.getStatus();

    // If user disabled 1-tap auto-upload for shares, route share items into UploadSheet for review.
    if (!status.autoUploadShares && shareItems.length > 0) {
      intakeDrainingRef.current = true;
      try {
        const files: File[] = [];
        for (const item of shareItems) {
          const file = await recallIntake.readQueuedItemAsFile(item.id);
          if (file) {
            files.push(file);
          }
          await recallIntake.acknowledgeQueuedItem(item.id);
        }
        if (files.length > 0) {
          setSharedIntakeFiles((prev) => [...prev, ...files]);
          setIsUploadOpen(true);
        }
      } finally {
        intakeDrainingRef.current = false;
        notifyIntakeStatusChanged();
      }
      if (watcherItems.length === 0) return;
    }

    const autoItems = status.autoUploadShares ? queue : watcherItems;
    if (autoItems.length === 0) return;

    intakeDrainingRef.current = true;
    if (intakeDismissTimerRef.current) {
      clearTimeout(intakeDismissTimerRef.current);
      intakeDismissTimerRef.current = null;
    }

    let uploaded = 0;
    let failed = 0;
    let hitLimit = false;
    const total = autoItems.length;
    const activeSource = autoItems[0].source;

    setIntakeBanner({
      phase: 'syncing',
      source: activeSource,
      current: 0,
      total,
      message:
        activeSource === 'share'
          ? `Saving ${total} shared screenshot${total === 1 ? '' : 's'} to your vault...`
          : `Auto-indexing ${total} new screenshot${total === 1 ? '' : 's'}...`,
    });

    try {
      for (let i = 0; i < autoItems.length; i += 1) {
        const item = autoItems[i];
        setIntakeBanner({
          phase: 'syncing',
          source: item.source,
          current: i + 1,
          total,
          message: `Uploading ${item.displayName}...`,
        });

        const file = await recallIntake.readQueuedItemAsFile(item.id);
        if (!file) {
          // File was deleted from device or unreadable; remove stale entry so queue won't jam.
          await recallIntake.acknowledgeQueuedItem(item.id);
          failed += 1;
          continue;
        }

        try {
          await api.uploadScreenshots([file]);
          await recallIntake.acknowledgeQueuedItem(item.id);
          uploaded += 1;
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (err?.code === 'UPGRADE_REQUIRED' || msg.toLowerCase().includes('limit reached')) {
            hitLimit = true;
            setIntakeBanner({
              phase: 'upgrade_required',
              source: item.source,
              current: uploaded,
              total,
              message: msg || 'Vault storage limit reached. Upgrade to continue auto-saving.',
            });
            break;
          }
          failed += 1;
        }
      }

      if (uploaded > 0) {
        await fetchScreenshots({ silent: true });
      }

      if (!hitLimit) {
        if (uploaded > 0 && failed === 0) {
          setIntakeBanner({
            phase: 'done',
            source: activeSource,
            current: uploaded,
            total,
            message: `Saved ${uploaded} screenshot${uploaded === 1 ? '' : 's'} — AI indexing running now.`,
          });
          scheduleIntakeDismiss(3600);
        } else if (uploaded > 0 && failed > 0) {
          setIntakeBanner({
            phase: 'error',
            source: activeSource,
            current: uploaded,
            total,
            message: `Saved ${uploaded}, ${failed} pending retry. Check your connection.`,
          });
        } else if (failed > 0) {
          setIntakeBanner({
            phase: 'error',
            source: activeSource,
            current: 0,
            total,
            message: `Could not sync ${failed} screenshot${failed === 1 ? '' : 's'}. Tap retry when online.`,
          });
        }
      }
    } finally {
      intakeDrainingRef.current = false;
      notifyIntakeStatusChanged();
    }
  }, [user, isPaid, fetchScreenshots, scheduleIntakeDismiss, notifyIntakeStatusChanged]);

  useEffect(() => {
    if (!user || !recallIntake.isSupported()) return;
    let disposed = false;

    // Drain any queued shares or background-detected screenshots after login / cold launch.
    const launchTimer = setTimeout(() => {
      if (!disposed) void drainNativeIntakeQueue({ openPaywallIfFree: false });
    }, 350);

    let shareHandle: { remove: () => Promise<void> } | null = null;
    let watchHandle: { remove: () => Promise<void> } | null = null;
    let appStateHandle: { remove: () => Promise<void> } | null = null;

    void recallIntake.addListener('sharesQueued', () => {
      if (!disposed) void drainNativeIntakeQueue({ openPaywallIfFree: true });
    }).then((h) => {
      if (disposed) {
        void h?.remove?.();
      } else {
        shareHandle = h;
      }
    });

    void recallIntake.addListener('screenshotsDetected', () => {
      if (!disposed) void drainNativeIntakeQueue({ openPaywallIfFree: false });
    }).then((h) => {
      if (disposed) {
        void h?.remove?.();
      } else {
        watchHandle = h;
      }
    });

    try {
      void CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && !disposed) {
          void drainNativeIntakeQueue({ openPaywallIfFree: false });
        }
      }).then((h) => {
        if (disposed) {
          void h?.remove?.();
        } else {
          appStateHandle = h;
        }
      });
    } catch {}

    const onManualDrain = () => {
      void drainNativeIntakeQueue({ openPaywallIfFree: true });
    };
    const onOnline = () => {
      void drainNativeIntakeQueue({ openPaywallIfFree: false });
    };

    window.addEventListener('recall:drain-intake', onManualDrain);
    window.addEventListener('online', onOnline);

    return () => {
      disposed = true;
      clearTimeout(launchTimer);
      window.removeEventListener('recall:drain-intake', onManualDrain);
      window.removeEventListener('online', onOnline);
      void shareHandle?.remove?.();
      void watchHandle?.remove?.();
      void appStateHandle?.remove?.();
      if (intakeDismissTimerRef.current) {
        clearTimeout(intakeDismissTimerRef.current);
      }
    };
  }, [user, drainNativeIntakeQueue]);

  return (
    <>
      {isPrivacyCurtainActive && (
        <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#F3F7FC]/95 backdrop-blur-md select-none">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#3478F6]/12 text-[#3478F6] mb-3">
            <Shield className="h-8 w-8 stroke-[2.2]" />
          </div>
          <p className="text-sm font-extrabold text-[#172B4D]">Recall Vault Shielded</p>
          <p className="text-xs text-slate-500 mt-1">Return to app to reveal content</p>
        </div>
      )}
      {showSplash && (
        <SplashScreen
          key={`${splashVariant}-${splashRunId}`}
          variant={splashVariant}
          userName={user?.name}
          onComplete={handleSplashComplete}
          durationMs={splashVariant === 'launch' ? 5600 : 2400}
        />
      )}

      {isSigningOut && (
        <SignOutTransition
          onSessionCleared={completeLogoutReset}
          onComplete={() => setIsSigningOut(false)}
        />
      )}

      {isInitializing ? (
        <div className="flex min-h-[100dvh] items-center justify-center bg-[#F3F7FC] text-[#172B4D]">
          <Loader2 className="h-8 w-8 animate-spin text-[#3478F6]" />
        </div>
      ) : !user ? (
        <AuthView onAuthSuccess={handleAuthSuccess} />
      ) : (
        <div className="relative min-h-[100dvh] bg-[#F3F7FC] text-[#172B4D] flex flex-col antialiased selection:bg-[#B9D9FF] selection:text-[#172B4D] overflow-x-clip">
      {/* Ambient Soft Light for Liquid Glass Refraction (Arctic Blue palette, hardware-accelerated static gradient) */}
      <div
        className="fixed inset-0 z-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 12% 5%, rgba(52, 120, 246, 0.08) 0%, transparent 48%), radial-gradient(circle at 88% 85%, rgba(185, 217, 255, 0.22) 0%, transparent 52%)',
        }}
      />

      {/* Top Mobile iOS Light Header (Statically Fixed) */}
      <TopHeader
        title="Recall"
        isProcessing={processingCount > 0}
        processingCount={processingCount}
        onRefresh={handleManualRefresh}
        isRefreshing={isRefreshing}
        showSearch={currentTab !== 'search'}
        searchQuery={libraryFilterQuery}
        visible={!isAnyModalActive}
        isBasic={user?.subscription_tier === 'basic'}
        isPro={user?.subscription_tier === 'pro'}
        onOpenSubscription={() => setIsSubscriptionOpen(true)}
        onSearchChange={(q) => {
          setLibraryFilterQuery(q);
          if (q.trim() && currentTab !== 'library') {
            setCurrentTab('library');
          }
        }}
        onSearchSubmit={(q) => {
          setSearchCategory('all');
          setQuery(q);
          setCurrentTab('search');
        }}
      />

      {/* Main Tab Views with Top Padding for Fixed Static Top Navbar */}
      <main
        className="relative z-10 flex-1 w-full"
        style={{ paddingTop: 'calc(74px + max(env(safe-area-inset-top, 0px), 28px))' }}
      >
        {currentTab === 'library' && (
          <LibraryView
            screenshots={screenshots}
            selectedCategory={selectedCategory}
            onSelectCategory={setSelectedCategory}
            onSelectScreenshot={(id) => handleOpenDetail(id)}
            onOpenUpload={() => setIsUploadOpen(true)}
            onRefresh={handleManualRefresh}
            filterQuery={libraryFilterQuery}
            onFilterChange={setLibraryFilterQuery}
            onSelectionModeChange={setIsSelectionMode}
            onActiveUndoChange={setHasActiveUndo}
            onModalStateChange={setIsLibraryModalOpen}
            isPaid={isPaid}
            isPro={user?.subscription_tier === 'pro'}
            onOpenSubscription={() => setIsSubscriptionOpen(true)}
            onQuickSearch={(q) => {
              setSearchCategory('all');
              setQuery(q);
              setCurrentTab('search');
            }}
          />
        )}

        {currentTab === 'search' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <SearchView
              query={query}
              onChangeQuery={setQuery}
              onSubmitSearch={handleSearch}
              onClearSearch={handleClearSearch}
              selectedCategory={searchCategory}
              onSelectCategory={setSearchCategory}
              isSearching={isSearching}
              searchResults={searchResults}
              searchError={searchError}
              onRetrySearch={() => handleSearch()}
              onSelectScreenshot={(id, res) => handleOpenDetail(id, res)}
              isPaid={isPaid}
              onOpenSubscription={() => setIsSubscriptionOpen(true)}
            />
          </Suspense>
        )}

        {currentTab === 'albums' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <AlbumsView
              screenshots={screenshots}
              onSelectScreenshot={(id) => handleOpenDetail(id)}
              onRefresh={handleManualRefresh}
              onModalStateChange={setIsAlbumsModalOpen}
              isIndexing={processingCount > 0}
              isPro={user?.subscription_tier === 'pro'}
              userId={user.id}
              onOpenSubscription={() => setIsSubscriptionOpen(true)}
            />
          </Suspense>
        )}

        {currentTab === 'settings' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <SettingsView
              user={user}
              screenshots={screenshots}
              onLogout={handleLogout}
              onRefresh={handleManualRefresh}
              onOpenSubscription={() => setIsSubscriptionOpen(true)}
            />
          </Suspense>
        )}
      </main>

      {/* Packwise Expo Floating 3D Liquid Glass Bottom Navigation Bar */}
      <BottomNav
        currentTab={currentTab}
        selectedCategory={selectedCategory}
        onSelectTab={(tab, category) => {
          setIsSelectionMode(false);
          setHasActiveUndo(false);

          // Re-tapping active module smoothly scrolls back to top (native iOS/Android feel)
          if (currentTab === tab && (!category || selectedCategory === category)) {
            window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
            return;
          }

          setCurrentTab(tab);
          if (category) {
            setSelectedCategory(category);
          }
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          if (document.documentElement) document.documentElement.scrollTop = 0;
          if (document.body) document.body.scrollTop = 0;
        }}
        onOpenUpload={() => setIsUploadOpen(true)}
        screenshotCount={screenshots.length}
        visible={!isSelectionMode && !hasActiveUndo && !isAnyModalActive}
        isIndexing={processingCount > 0}
      />

      {/* Upload Mobile Sheet */}
      {isUploadOpen && (
        <Suspense fallback={null}>
          <UploadSheet
            isOpen={isUploadOpen}
            onClose={() => setIsUploadOpen(false)}
            user={user}
            currentScreenshotCount={screenshots.length}
            onOpenSubscription={() => setIsSubscriptionOpen(true)}
            initialFiles={sharedIntakeFiles}
            onClearInitialFiles={() => setSharedIntakeFiles([])}
            onUploadSuccess={() => {
              void fetchScreenshots();
            }}
          />
        </Suspense>
      )}

      {/* Subscription & Cloud Membership Dedicated View */}
      {isSubscriptionOpen && (
        <Suspense fallback={null}>
          <SubscriptionView
            isOpen={isSubscriptionOpen}
            onClose={() => setIsSubscriptionOpen(false)}
            user={user}
            onSubscriptionUpdated={(updatedUser) => {
              setUser(updatedUser);
              void fetchScreenshots();
            }}
          />
        </Suspense>
      )}

      {/* Screenshot Detail Mobile Sheet */}
      {selectedScreenshotId && (
        <Suspense fallback={null}>
          <ScreenshotDetailSheet
            screenshotId={selectedScreenshotId}
            initialScreenshot={screenshots.find((s) => s.id === selectedScreenshotId)}
            searchResult={selectedSearchResult}
            isPaid={isPaid}
            isPro={user?.subscription_tier === 'pro'}
            onOpenSubscription={() => setIsSubscriptionOpen(true)}
            onClose={() => {
              setSelectedScreenshotId(null);
              setSelectedSearchResult(undefined);
            }}
            onDeleted={() => {
              void fetchScreenshots();
            }}
            onUpdated={() => {
              void fetchScreenshots();
            }}
            onSelectTag={(tag) => {
              setSelectedScreenshotId(null);
              setSelectedSearchResult(undefined);
              setSearchCategory('all');
              setQuery(tag);
              setCurrentTab('search');
            }}
            onSelectRelated={(id) => {
              setSelectedSearchResult(undefined);
              setSelectedScreenshotId(id);
            }}
          />
        </Suspense>
      )}

      {/* Android Hardware Back Press Exit Toast */}
      <IntakeStatusPill
        state={intakeBanner}
        onDismiss={() => setIntakeBanner(null)}
        onRetry={() => void drainNativeIntakeQueue()}
        onUpgrade={() => {
          setIntakeBanner(null);
          setIsSubscriptionOpen(true);
        }}
      />

      <AnimatePresence>
        {exitToast && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-x-0 z-[120] flex justify-center pointer-events-none px-4"
            style={{ bottom: 'calc(5.75rem + env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="rounded-full bg-[#172B4D]/90 backdrop-blur-md border border-white/25 text-white text-[12px] font-semibold px-4 py-2 shadow-lg shadow-black/15">
              {exitToast}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
        </div>
      )}
    </>
  );
};

export default App;
