import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type IntakeSource = 'share' | 'watcher';
export type MediaPermissionState = 'granted' | 'limited' | 'denied' | 'prompt';

export interface QueuedIntakeItem {
  id: string;
  source: IntakeSource;
  displayName: string;
  mimeType: string;
  size: number;
  dateAdded: number;
}

export interface RecallIntakeStatus {
  supported: boolean;
  permissionState: MediaPermissionState;
  watcherEnabled: boolean;
  backgroundEnabled: boolean;
  autoUploadShares: boolean;
  notificationsGranted: boolean;
  pendingShareCount: number;
  pendingWatcherCount: number;
  lastScanAt: number | null;
  totalAutoQueued: number;
}

export interface ReadQueuedItemResult {
  id: string;
  source: IntakeSource;
  name: string;
  mimeType: string;
  size: number;
  base64: string;
}

export interface ScanScreenshotsResult {
  count: number;
  items: QueuedIntakeItem[];
  status: RecallIntakeStatus;
}

interface RecallIntakeNativePlugin {
  getStatus(): Promise<RecallIntakeStatus>;
  requestMediaPermission(): Promise<RecallIntakeStatus>;
  requestNotificationPermission(): Promise<RecallIntakeStatus>;
  setWatcherEnabled(options: { enabled: boolean; background?: boolean }): Promise<RecallIntakeStatus>;
  setAutoUploadShares(options: { enabled: boolean }): Promise<RecallIntakeStatus>;
  scanRecentScreenshots(options?: { hours?: number; limit?: number }): Promise<ScanScreenshotsResult>;
  getPendingQueue(): Promise<{ items: QueuedIntakeItem[] }>;
  readQueuedItem(options: { id: string }): Promise<ReadQueuedItemResult>;
  acknowledgeQueuedItem(options: { id: string }): Promise<RecallIntakeStatus>;
  clearQueuedItems(options?: { source?: 'share' | 'watcher' | 'all' }): Promise<{ removed: number; status: RecallIntakeStatus }>;
  addListener(
    eventName: 'sharesQueued' | 'screenshotsDetected',
    listenerFunc: (event: { count: number; items: QueuedIntakeItem[] }) => void
  ): Promise<PluginListenerHandle>;
}

const NativeRecallIntake = registerPlugin<RecallIntakeNativePlugin>('RecallIntake');

const DEFAULT_WEB_STATUS: RecallIntakeStatus = {
  supported: false,
  permissionState: 'prompt',
  watcherEnabled: false,
  backgroundEnabled: false,
  autoUploadShares: true,
  notificationsGranted: false,
  pendingShareCount: 0,
  pendingWatcherCount: 0,
  lastScanAt: null,
  totalAutoQueued: 0,
};

export function isAndroidIntakeSupported(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function base64ToFile(base64: string, filename: string, mimeType: string): File {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename || `recall-${Date.now()}.jpg`, {
    type: mimeType || 'image/jpeg',
    lastModified: Date.now(),
  });
}

export const recallIntake = {
  isSupported: isAndroidIntakeSupported,

  async getStatus(): Promise<RecallIntakeStatus> {
    if (!isAndroidIntakeSupported()) return DEFAULT_WEB_STATUS;
    try {
      return await NativeRecallIntake.getStatus();
    } catch {
      return DEFAULT_WEB_STATUS;
    }
  },

  async requestMediaPermission(): Promise<RecallIntakeStatus> {
    if (!isAndroidIntakeSupported()) return DEFAULT_WEB_STATUS;
    return NativeRecallIntake.requestMediaPermission();
  },

  async requestNotificationPermission(): Promise<RecallIntakeStatus> {
    if (!isAndroidIntakeSupported()) return DEFAULT_WEB_STATUS;
    return NativeRecallIntake.requestNotificationPermission();
  },

  async setWatcherEnabled(enabled: boolean, background = enabled): Promise<RecallIntakeStatus> {
    if (!isAndroidIntakeSupported()) return DEFAULT_WEB_STATUS;
    return NativeRecallIntake.setWatcherEnabled({ enabled, background });
  },

  async setAutoUploadShares(enabled: boolean): Promise<RecallIntakeStatus> {
    if (!isAndroidIntakeSupported()) return DEFAULT_WEB_STATUS;
    return NativeRecallIntake.setAutoUploadShares({ enabled });
  },

  async scanRecentScreenshots(options?: { hours?: number; limit?: number }): Promise<ScanScreenshotsResult> {
    if (!isAndroidIntakeSupported()) {
      return { count: 0, items: [], status: DEFAULT_WEB_STATUS };
    }
    return NativeRecallIntake.scanRecentScreenshots(options);
  },

  async getPendingQueue(): Promise<QueuedIntakeItem[]> {
    if (!isAndroidIntakeSupported()) return [];
    try {
      const res = await NativeRecallIntake.getPendingQueue();
      return Array.isArray(res?.items) ? res.items : [];
    } catch {
      return [];
    }
  },

  async readQueuedItemAsFile(id: string): Promise<File | null> {
    if (!isAndroidIntakeSupported()) return null;
    try {
      const payload = await NativeRecallIntake.readQueuedItem({ id });
      if (!payload?.base64) return null;
      return base64ToFile(payload.base64, payload.name, payload.mimeType);
    } catch {
      return null;
    }
  },

  async acknowledgeQueuedItem(id: string): Promise<RecallIntakeStatus> {
    if (!isAndroidIntakeSupported()) return DEFAULT_WEB_STATUS;
    return NativeRecallIntake.acknowledgeQueuedItem({ id });
  },

  async clearQueuedItems(source: 'share' | 'watcher' | 'all' = 'all'): Promise<{ removed: number; status: RecallIntakeStatus }> {
    if (!isAndroidIntakeSupported()) return { removed: 0, status: DEFAULT_WEB_STATUS };
    return NativeRecallIntake.clearQueuedItems({ source });
  },

  async addListener(
    eventName: 'sharesQueued' | 'screenshotsDetected',
    listener: (event: { count: number; items: QueuedIntakeItem[] }) => void
  ): Promise<PluginListenerHandle | null> {
    if (!isAndroidIntakeSupported()) return null;
    try {
      return await NativeRecallIntake.addListener(eventName, listener);
    } catch {
      return null;
    }
  },
};
