import React, { useState, useRef, useEffect } from 'react';
import { RefreshCw, Loader2, Search, X, ArrowRight, Crown, Zap } from 'lucide-react';
import { RecallEmblem } from './RecallEmblem';

interface TopHeaderProps {
  title?: string;
  isProcessing: boolean;
  processingCount: number;
  onRefresh: () => void;
  isRefreshing: boolean;
  showSearch?: boolean;
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  onSearchSubmit?: (q: string) => void;
  visible?: boolean;
  isBasic?: boolean;
  isPro?: boolean;
  onOpenSubscription?: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  title,
  isProcessing,
  processingCount,
  onRefresh,
  isRefreshing,
  showSearch = true,
  searchQuery = '',
  onSearchChange,
  onSearchSubmit,
  visible = true,
  isBasic = false,
  isPro = false,
  onOpenSubscription,
}) => {
  const [isLocalSpinning, setIsLocalSpinning] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [brandPulseSeq, setBrandPulseSeq] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleBrandPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    setBrandPulseSeq((n) => n + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!showSearch) {
      setIsSearchOpen(false);
    }
  }, [showSearch]);

  useEffect(() => {
    if (isSearchOpen) {
      const id = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(id);
    }
  }, [isSearchOpen]);

  const handleRefreshClick = () => {
    if (isRefreshing || isLocalSpinning) return;
    setIsLocalSpinning(true);
    onRefresh();
    setTimeout(() => {
      setIsLocalSpinning(false);
    }, 750);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed && onSearchSubmit) {
      onSearchSubmit(trimmed);
      setIsSearchOpen(false);
    }
  };

  const handleCloseOrClear = () => {
    if (searchQuery.trim()) {
      onSearchChange?.('');
      inputRef.current?.focus();
    } else {
      setIsSearchOpen(false);
    }
  };

  const isSpinning = isRefreshing || isLocalSpinning;
  const activeSearchMode = showSearch && (isSearchOpen || Boolean(searchQuery.trim()));

  return (
    <div
      className={`fixed top-0 inset-x-0 z-30 select-none pointer-events-none transition-all duration-200 ease-out ${
        visible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-6 invisible'
      }`}
      style={{ paddingTop: 'max(env(safe-area-inset-top, 0px), 28px)' }}
    >
      {/* Subtle Cloudy Header Blur under the Top Nav Bar (Expo Project reference) */}
      <div
        className="absolute inset-x-0 top-0 pointer-events-none -z-10"
        style={{
          height: 'calc(88px + max(env(safe-area-inset-top, 0px), 28px))',
          background:
            'linear-gradient(to bottom, rgba(243, 247, 252, 0.92) 0%, rgba(235, 243, 253, 0.40) 50%, transparent 100%)',
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
          maskImage: 'linear-gradient(to bottom, black 40%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to bottom, black 40%, transparent 100%)',
        }}
      />

      <div className="max-w-md mx-auto px-4 pt-2">
        {/* Separate Floating Top Capsule like Bottom Nav Bar */}
        <header className="pointer-events-auto relative rounded-[32px] top-glass-bar px-3.5 sm:px-4 h-13.5 flex items-center justify-between gap-2 overflow-hidden">
          {/* Top specular highlight hairline */}
          <div
            className="absolute top-0 left-6 right-6 h-px pointer-events-none rounded-full"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.95) 30%, rgba(255,255,255,1) 50%, rgba(255,255,255,0.95) 70%, transparent 100%)',
            }}
          />

          {activeSearchMode ? (
            <form onSubmit={handleFormSubmit} className="flex w-full items-center gap-2">
              <Search className="h-4.5 w-4.5 shrink-0 text-[#3478F6] stroke-[2.2]" />
              <input
                ref={inputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange?.(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    onSearchChange?.('');
                    setIsSearchOpen(false);
                  }
                }}
                placeholder="Search photos, people, colors, chats..."
                className="w-full bg-transparent text-[13px] font-semibold text-[#172B4D] placeholder:text-[#4A5D78]/70 focus:outline-none select-text"
              />
              <button
                type="button"
                onClick={handleCloseOrClear}
                aria-label={searchQuery ? 'Clear search' : 'Close search'}
                className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-full liquid-glass-pill text-[#4A5D78] active:scale-90 transition-transform cursor-pointer"
              >
                <X className="h-3.5 w-3.5 stroke-[2.2]" />
              </button>
              {searchQuery.trim() && onSearchSubmit && (
                <button
                  type="submit"
                  className="flex h-8 shrink-0 items-center gap-1 rounded-full liquid-btn-primary px-3 text-[11px] font-bold text-white active:scale-95 transition-transform cursor-pointer"
                >
                  <span>AI</span>
                  <ArrowRight className="h-3 w-3 stroke-[2.4]" />
                </button>
              )}
            </form>
          ) : (
            <>
              {/* Brand / Distinctive Title & Branded Screenshot Emblem */}
              <div
                onPointerUp={handleBrandPointerUp}
                title="Double-tap Recall"
                className="relative flex min-w-0 items-center gap-2 cursor-pointer select-none active:scale-[0.97] transition-transform duration-150 ease-out"
              >
                <div className="relative flex shrink-0 items-center justify-center">
                  {brandPulseSeq > 0 && (
                    <span
                      key={`halo-${brandPulseSeq}`}
                      className="pointer-events-none absolute inset-0 rounded-[14px] border border-[#3478F6]/45"
                      style={{
                        animation: 'navbarEmblemHalo 560ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
                        willChange: 'transform, opacity',
                      }}
                    />
                  )}
                  <div
                    key={`emblem-${brandPulseSeq}`}
                    style={
                      brandPulseSeq > 0
                        ? {
                            animation:
                              'navbarEmblemDoubleTap 520ms cubic-bezier(0.22, 1, 0.36, 1) both',
                            willChange: 'transform',
                          }
                        : undefined
                    }
                  >
                    <RecallEmblem className="h-8.5 w-8.5" glow={brandPulseSeq > 0} />
                  </div>
                </div>

                {/* Distinctive Recall Wordmark & Subscription Badge */}
                <div className="flex min-w-0 items-center gap-1.5">
                  <h1 className="font-['Outfit'] text-[18px] font-extrabold tracking-[-0.03em] text-[#172B4D] leading-none select-none whitespace-nowrap">
                    {title || 'Recall'}
                    <span
                      key={`dot-${brandPulseSeq}`}
                      style={
                        brandPulseSeq > 0
                          ? {
                              display: 'inline-block',
                              animation:
                                'navbarDotHop 460ms cubic-bezier(0.22, 1, 0.36, 1) 60ms both',
                              willChange: 'transform',
                            }
                          : { display: 'inline-block' }
                      }
                      className="text-[#3478F6] font-black ml-0.5 select-none"
                    >
                      .
                    </span>
                  </h1>

                  {isPro ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSubscription?.();
                      }}
                      title="Recall Pro Active — Tap to view perks"
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-gradient-to-r from-amber-500/15 via-yellow-400/25 to-amber-500/15 px-1.5 py-0.5 border border-amber-400/40 text-[9px] font-black tracking-wider text-amber-700 shadow-2xs cursor-pointer active:scale-95 transition-transform"
                    >
                      <Crown className="h-2.5 w-2.5 shrink-0 text-amber-600 fill-amber-500" />
                      <span>PRO</span>
                    </button>
                  ) : isBasic ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSubscription?.();
                      }}
                      title="Recall Basic Active — Tap to upgrade to Pro"
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-blue-500/15 text-blue-700 px-1.5 py-0.5 border border-blue-400/30 text-[9px] font-black tracking-wider shadow-2xs cursor-pointer active:scale-95 transition-transform"
                    >
                      <Zap className="h-2.5 w-2.5 shrink-0 text-blue-600 fill-blue-500" />
                      <span>BASIC</span>
                    </button>
                  ) : onOpenSubscription ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSubscription();
                      }}
                      title="Upgrade to Recall Plans"
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-blue-50/90 hover:bg-blue-100/90 px-2 py-0.5 border border-blue-200/70 text-[9.5px] font-bold text-[#3478F6] transition-all cursor-pointer active:scale-95 shadow-2xs backdrop-blur-md"
                    >
                      <Crown className="h-2.5 w-2.5 shrink-0 text-[#3478F6] stroke-[2.4]" />
                      <span>Upgrade</span>
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Right actions: Integrated Search Toggle, Synced Status & Refresh */}
              <div className="flex shrink-0 items-center gap-1.5">
                {isProcessing ? (
                  <div
                    title={`Indexing ${processingCount} screenshot${processingCount === 1 ? '' : 's'}`}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/12 border border-amber-500/25 px-2 py-1 text-[10.5px] font-bold text-amber-700 leading-none"
                  >
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-amber-600" />
                    <span className="tabular-nums">
                      <span className="hidden min-[410px]:inline">Indexing </span>
                      {processingCount}
                      <span className="hidden min-[375px]:inline min-[410px]:hidden"> left</span>
                    </span>
                  </div>
                ) : (
                  <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 py-1 text-[11px] text-[#4A5D78]/80 font-medium select-none">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full transition-all duration-300 ${
                        isSpinning ? 'bg-[#3478F6] scale-110 shadow-[0_0_6px_rgba(52,120,246,0.6)]' : 'bg-emerald-500/80'
                      }`}
                    />
                    <span className="tracking-tight">{isSpinning ? 'Updating...' : 'Synced'}</span>
                  </div>
                )}

                {showSearch && (
                  <button
                    type="button"
                    onClick={() => setIsSearchOpen(true)}
                    aria-label="Quick search library"
                    title="Search library"
                    className="flex h-8.5 w-8.5 items-center justify-center rounded-full liquid-glass-pill text-[#3478F6] active:scale-90 transition-all duration-150 cursor-pointer focus:outline-none"
                    style={{ WebkitTapHighlightColor: 'transparent' }}
                  >
                    <Search className="h-3.5 w-3.5 stroke-[2.2]" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleRefreshClick}
                  disabled={isSpinning}
                  aria-label="Refresh library"
                  className="flex h-8.5 w-8.5 items-center justify-center rounded-full liquid-glass-pill text-[#4A5D78] active:scale-90 transition-all duration-150 cursor-pointer focus:outline-none"
                  style={{ WebkitTapHighlightColor: 'transparent' }}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 stroke-[2] transition-colors duration-200 ${
                      isSpinning ? 'subtle-refresh-spin text-[#3478F6]' : 'text-[#4A5D78]'
                    }`}
                  />
                </button>
              </div>
            </>
          )}
        </header>
      </div>
    </div>
  );
};
