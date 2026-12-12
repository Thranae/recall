import React from 'react';
import { motion } from 'framer-motion';
import { Layers, Search, Plus, FolderHeart, User } from 'lucide-react';

export type TabType = 'library' | 'search' | 'albums' | 'settings';

interface BottomNavProps {
  currentTab: TabType;
  selectedCategory?: string;
  onSelectTab: (tab: TabType, category?: string) => void;
  onOpenUpload: () => void;
  screenshotCount: number;
  visible?: boolean;
  isIndexing?: boolean;
}

type TabItem = {
  key: TabType;
  label: string;
  Icon: typeof Layers;
  category?: string;
};

const TABS: (TabItem | null)[] = [
  { key: 'library', label: 'Library', Icon: Layers, category: 'all' },
  { key: 'search', label: 'Search', Icon: Search },
  null,
  { key: 'albums', label: 'Albums', Icon: FolderHeart },
  { key: 'settings', label: 'Settings', Icon: User },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  currentTab,
  selectedCategory = 'all',
  onSelectTab,
  onOpenUpload,
  visible = true,
  isIndexing = false,
}) => {
  const isActive = (key: string, category?: string) => {
    if (key === 'library' && category === 'chat')
      return currentTab === 'library' && selectedCategory === 'chat';
    if (key === 'library')
      return currentTab === 'library' && selectedCategory !== 'chat';
    return currentTab === key;
  };

  return (
    <div
      className={`fixed bottom-0 inset-x-0 z-40 select-none pointer-events-none transition-all duration-200 ease-out ${
        visible ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 invisible'
      }`}
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {/* Subtle Cloudy Footer Blur under the Bottom Nav Bar (Expo project reference) */}
      <div
        className="absolute inset-x-0 bottom-0 pointer-events-none -z-10"
        style={{
          height: 'calc(88px + env(safe-area-inset-bottom, 0px))',
          background:
            'linear-gradient(to top, rgba(243, 247, 252, 0.92) 0%, rgba(235, 243, 253, 0.40) 45%, transparent 100%)',
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
          maskImage: 'linear-gradient(to top, black 40%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to top, black 40%, transparent 100%)',
        }}
      />

      <div className="max-w-md mx-auto px-4 pb-3">
        {/* Outer container allows elevated orb to extend upward cleanly */}
        <div className="pointer-events-auto relative w-full">
          {/* Main Floating Plump Liquid Glass Bar Body */}
          <div className="relative rounded-[40px] nav-glass-bar px-1.5">
            {/* Top specular highlight hairline */}
            <div
              className="absolute top-0 left-6 right-6 h-px pointer-events-none rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.95) 30%, rgba(255,255,255,1) 50%, rgba(255,255,255,0.95) 70%, transparent 100%)',
              }}
            />

            {/* 5-Column Symmetrical Grid */}
            <div className="relative z-10 grid grid-cols-5 h-17 items-center">
              {TABS.map((item, idx) => {
                if (item === null) {
                  return (
                    <div key="center-add-orb" className="relative flex flex-col items-center justify-center h-full">
                      {/* Packwise Elevated Center Add Orb */}
                      <motion.button
                        type="button"
                        onClick={onOpenUpload}
                        whileTap={{ scale: 0.9 }}
                        transition={{ type: 'spring', stiffness: 450, damping: 28 }}
                        aria-label="Upload Screenshot"
                        className="absolute -top-5 flex items-center justify-center cursor-pointer focus:outline-none"
                        style={{ WebkitTapHighlightColor: 'transparent' }}
                      >
                        {/* Outer Frosted Halo Ring */}
                        <div className="flex h-14 w-14 items-center justify-center rounded-full nav-orb-halo">
                          {/* Inner Slate-Blue Liquid Dome with Glossy Crest */}
                          <div className="flex h-11 w-11 items-center justify-center rounded-full nav-orb-dome text-white">
                            <Plus className="h-5 w-5 stroke-[2.8]" />
                          </div>
                        </div>
                      </motion.button>
                      <span className="mt-8 text-[9.5px] font-bold text-[#4A5D78] uppercase tracking-wider leading-none">
                        Add
                      </span>
                    </div>
                  );
                }

                const active = isActive(item.key, item.category);
                const { Icon, label } = item;

                return (
                  <button
                    key={`${item.key}-${label}-${idx}`}
                    type="button"
                    onClick={() => onSelectTab(item.key, item.category)}
                    className="relative flex flex-col items-center justify-center h-full w-full cursor-pointer focus:outline-none transition-transform duration-150 ease-out active:scale-95 py-1"
                    style={{ WebkitTapHighlightColor: 'transparent' }}
                  >
                    {active && (
                      <motion.span
                        layoutId="recallBottomNavActivePill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="pointer-events-none absolute inset-x-1.5 inset-y-1.5 rounded-[22px] bg-[#3478F6]/[0.09] border border-[#3478F6]/15"
                      />
                    )}
                    {/* Plumpy Liquid Glass Icon Pod (Expo Style) */}
                    <div className="relative z-10 flex items-center justify-center">
                      {active ? (
                        <div className="nav-selected-icon-pod">
                          <Icon className="h-5 w-5 stroke-[2.4] text-[#3478F6]" />
                        </div>
                      ) : (
                        <div className="nav-unselected-icon-pod">
                          <Icon className="h-4.5 w-4.5 stroke-[2.4] text-[#172B4D]" />
                        </div>
                      )}

                      {/* Micro pulse indicator when albums are indexing / setting up */}
                      {item.key === 'albums' && isIndexing && (
                        <span className="absolute -top-1 -right-1 flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#3478F6] opacity-75" />
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-[#3478F6] border border-white" />
                        </span>
                      )}
                    </div>

                    <span
                      className={`relative z-10 text-[9.5px] uppercase tracking-wider leading-none transition-all duration-200 ${
                        active
                          ? 'mt-0.5 font-extrabold text-[#3478F6]'
                          : 'mt-1 font-bold text-[#4A5D78]'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
