import type {
  User,
  Screenshot,
  ExtractedMessage,
  GameResult,
  SearchResponse,
  SubscriptionInfo,
  SubscriptionPlanDetail,
  SubscriptionPlan,
  SpendRadarResponse,
  SafeShareLinkItem,
  PublicSafeSharePayload,
} from '../types';
import { Capacitor } from '@capacitor/core';

export const PROD_BACKEND_URL = 'https://recall-pro.vercel.app/api';

export function getApiBase(): string {
  if (typeof window === 'undefined') return '/api';

  const envUrl = (import.meta as any).env?.VITE_API_URL;
  if (envUrl) return envUrl;

  try {
    if (Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'web') {
      return PROD_BACKEND_URL;
    }
  } catch {
    // fallback to location heuristics below
  }

  const loc = window.location;
  if (
    loc.protocol === 'capacitor:' ||
    loc.protocol === 'file:' ||
    loc.protocol === 'ionic:' ||
    loc.protocol === 'content:'
  ) {
    return PROD_BACKEND_URL;
  }

  if (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') {
    if (loc.port !== '5173') {
      return PROD_BACKEND_URL;
    }
  }

  return '/api';
}

export function getAuthToken(): string | null {
  return localStorage.getItem('recall_auth_token');
}

export function setAuthToken(token: string): void {
  localStorage.setItem('recall_auth_token', token);
}

export function removeAuthToken(): void {
  localStorage.removeItem('recall_auth_token');
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const apiBase = getApiBase();
  let res: Response;
  try {
    res = await fetch(`${apiBase}${endpoint}`, {
      ...options,
      headers,
    });
  } catch (netErr) {
    // Retry once after 350ms on mobile network transient drop
    await new Promise((resolve) => setTimeout(resolve, 350));
    res = await fetch(`${apiBase}${endpoint}`, {
      ...options,
      headers,
    });
  }

  const contentType = res.headers.get('content-type') || '';

  if (!res.ok) {
    if (res.status === 401) {
      removeAuthToken();
    }
    if (contentType.includes('application/json')) {
      const errorBody = await res.json().catch(() => ({}));
      const err = new Error(errorBody.error || `Request failed with status ${res.status}`);
      Object.assign(err, errorBody);
      throw err;
    } else {
      const text = await res.text().catch(() => '');
      throw new Error(`Server error (${res.status}): ${text.slice(0, 100)}`);
    }
  }

  if (contentType.includes('application/json')) {
    return res.json() as Promise<T>;
  }

  const text = await res.text().catch(() => '');
  if (text.trim().startsWith('<!doctype') || text.trim().startsWith('<html')) {
    throw new Error('Unable to connect to Recall servers. Please verify your internet connection.');
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('Received non-JSON response from server.');
  }
}

function uploadFormDataWithXhr<T>(
  endpoint: string,
  formData: FormData,
  onProgress?: (loaded: number, total: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const apiBase = getApiBase();
    xhr.open('POST', `${apiBase}${endpoint}`);

    const token = getAuthToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(event.loaded, event.total);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const json = JSON.parse(xhr.responseText);
          resolve(json);
        } catch {
          resolve(xhr.responseText as unknown as T);
        }
      } else {
        try {
          const err = JSON.parse(xhr.responseText);
          reject(new Error(err.error || err.message || `Upload failed with status ${xhr.status}`));
        } catch {
          reject(new Error(`Upload failed with status ${xhr.status}`));
        }
      }
    };

    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.ontimeout = () => reject(new Error('Upload timed out'));
    xhr.send(formData);
  });
}

export const api = {
  askVault: (query: string, category?: string) =>
    request<import('../types').VaultAskResponse>('/search/ask', {
      method: 'POST',
      body: JSON.stringify({ query, category }),
    }),

  askScreenshot: (
    id: string,
    question: string,
    history?: Array<{ role: 'user' | 'assistant'; text: string }>
  ) =>
    request<import('../types').ImageQuestionResponse>(`/screenshots/${encodeURIComponent(id)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question, history }),
    }),

  chatScreenshot: (
    id: string,
    messages: Array<{ role: 'user' | 'assistant'; text: string }>,
    question?: string
  ) =>
    request<import('../types').ImageQuestionResponse>(`/screenshots/${encodeURIComponent(id)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ messages, question }),
    }),

  aiRedactScreenshot: (
    id: string,
    instruction: string,
    ocrWords?: import('../types').AiRedactWordHint[]
  ) =>
    request<import('../types').AiRedactResponse>(`/screenshots/${encodeURIComponent(id)}/ai-redact`, {
      method: 'POST',
      body: JSON.stringify({ instruction, ocrWords }),
    }),

  reanalyzeBatch: () =>
    request<import('../types').BatchReanalyzeResponse>('/screenshots/batch/reanalyze-all', {
      method: 'POST',
    }),

  getSimilarScreenshots: (id: string) =>
    request<{ similar: import('../types').SimilarMemoryItem[] }>(`/screenshots/${encodeURIComponent(id)}/similar`),

  getCoachInsights: (id: string) =>
    request<import('../types').SmartCoachResponse>(`/screenshots/${encodeURIComponent(id)}/coach`, {
      method: 'POST',
    }),

  getVaultInsights: () =>
    request<import('../types').VaultInsightsSummary>('/screenshots/insights/summary'),

  cleanDuplicates: (ids: string[]) =>
    request<{ success: boolean; deleted: number }>('/screenshots/duplicates/clean', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),

  getThreads: () =>
    request<{ threads: import('../types').ThreadGroup[] }>('/screenshots/threads'),

  getVaultDigest: () =>
    request<import('../types').VaultDigestResponse>('/screenshots/digest'),

  getClutterCandidates: () =>
    request<{ candidates: import('../types').ClutterCandidate[] }>('/screenshots/clutter'),

  purgeClutter: (ids: string[]) =>
    request<{ success: boolean; purged: number }>('/screenshots/clutter/purge', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  // Auth
  async login(email: string, password: string): Promise<{ token: string; user: User }> {
    const data = await request<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(data.token);
    return data;
  },

  async signup(
    email: string,
    password: string,
    name: string
  ): Promise<{ success: boolean; message: string; email: string; dev_otp?: string }> {
    return request<{ success: boolean; message: string; email: string; dev_otp?: string }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },

  async verifySignupOtp(email: string, otp: string): Promise<{ token: string; user: User }> {
    const data = await request<{ token: string; user: User }>('/auth/verify-signup', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    });
    setAuthToken(data.token);
    return data;
  },

  async resendOtp(email: string): Promise<{ success: boolean; message: string; dev_otp?: string }> {
    return request<{ success: boolean; message: string; dev_otp?: string }>('/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  async forgotPassword(email: string): Promise<{ success: boolean; message: string; dev_otp?: string }> {
    return request<{ success: boolean; message: string; dev_otp?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  async verifyOtp(email: string, otp: string): Promise<{ token: string; user: User }> {
    const data = await request<{ token: string; user: User }>('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    });
    setAuthToken(data.token);
    return data;
  },

  async register(email: string, password: string, name: string): Promise<{ token: string; user: User }> {
    const data = await request<{ token: string; user: User }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, name, direct: true }),
    });
    setAuthToken(data.token);
    return data;
  },

  async loginGoogle(payload: {
    tokenId?: string;
    credential?: string;
    email?: string;
    name?: string;
    picture?: string;
    sub?: string;
  }): Promise<{ token: string; user: User }> {
    const data = await request<{ token: string; user: User }>('/auth/google', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthToken(data.token);
    return data;
  },

  async getCurrentUser(): Promise<User | null> {
    const token = getAuthToken();
    if (!token) return null;
    try {
      const data = await request<{ user: User }>('/auth/me');
      return data.user;
    } catch {
      removeAuthToken();
      return null;
    }
  },

  logout(): void {
    removeAuthToken();
  },

  // Screenshots (Compress oversized photos client-side & upload concurrently in batches of 5 for near-instant uploads)
  async optimizeImageForUpload(file: File): Promise<File> {
    const MIN_COMPRESS_BYTES = 450 * 1024;
    if (
      file.size < MIN_COMPRESS_BYTES ||
      /\.(gif|svg|heic|heif)$/i.test(file.name) ||
      file.type === 'image/gif' ||
      file.type === 'image/svg+xml'
    ) {
      return file;
    }

    try {
      const MAX_DIM = 1600;
      let width = 0;
      let height = 0;
      let drawSource: CanvasImageSource | null = null;
      let objectUrl: string | null = null;
      let bitmap: ImageBitmap | null = null;

      if (typeof createImageBitmap === 'function') {
        bitmap = await createImageBitmap(file);
        width = bitmap.width;
        height = bitmap.height;
        drawSource = bitmap;
      } else {
        objectUrl = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = objectUrl!;
        });
        width = img.naturalWidth || img.width;
        height = img.naturalHeight || img.height;
        drawSource = img;
      }

      if (!width || !height || !drawSource) {
        if (bitmap) bitmap.close();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return file;
      }

      const scale = Math.min(1, MAX_DIM / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (bitmap) bitmap.close();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return file;
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(drawSource, 0, 0, targetW, targetH);

      if (bitmap) bitmap.close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.84)
      );
      if (!blob || blob.size >= file.size * 0.9) {
        return file;
      }

      const baseName = file.name.replace(/\.[^/.]+$/, '') || 'screenshot';
      return new File([blob], `${baseName}.jpg`, {
        type: 'image/jpeg',
        lastModified: file.lastModified,
      });
    } catch {
      return file;
    }
  },

  async uploadScreenshots(
    files: File[],
    onProgress?: (percent: number) => void
  ): Promise<{ message: string; screenshots: any[] }> {
    const allScreenshots: any[] = [];
    const errors: string[] = [];

    if (files.length === 0) {
      return { message: 'No files to upload', screenshots: [] };
    }

    onProgress?.(5);

    // Track bytes transmitted across all files for true smooth continuous circular progress
    const totalBytes = Math.max(1, files.reduce((acc, f) => acc + f.size, 0));
    const loadedBytesMap = new Map<number, number>();

    const updateAggregatedProgress = () => {
      let loaded = 0;
      for (const b of loadedBytesMap.values()) loaded += b;
      // Scale from 5% to 95% during network transmission
      const pct = 5 + Math.round((loaded / totalBytes) * 90);
      onProgress?.(Math.min(96, Math.max(5, pct)));
    };

    // Parallel client optimization + upload chunking (5 at a time) for sub-second perceived upload
    const CHUNK_SIZE = 5;
    for (let i = 0; i < files.length; i += CHUNK_SIZE) {
      const chunk = files.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        chunk.map(async (rawFile, chunkIdx) => {
          const globalIdx = i + chunkIdx;
          try {
            const file = await this.optimizeImageForUpload(rawFile);
            const formData = new FormData();
            formData.append('screenshots', file);

            const res = await uploadFormDataWithXhr<{ message: string; screenshots: any[] }>(
              '/screenshots/upload',
              formData,
              (fileLoaded, fileTotal) => {
                const ratio = fileTotal > 0 ? fileLoaded / fileTotal : 0;
                loadedBytesMap.set(globalIdx, ratio * rawFile.size);
                updateAggregatedProgress();
              }
            );

            loadedBytesMap.set(globalIdx, rawFile.size);
            updateAggregatedProgress();

            if (res.screenshots) {
              allScreenshots.push(...res.screenshots);
            }
          } catch (err: any) {
            errors.push(`${rawFile.name}: ${err.message || 'failed'}`);
          }
        })
      );
    }

    if (allScreenshots.length === 0 && errors.length > 0) {
      throw new Error(errors[0]);
    }

    onProgress?.(100);

    return {
      message: `Successfully uploaded ${allScreenshots.length} screenshots.${errors.length > 0 ? ` ${errors.length} failed.` : ''}`,
      screenshots: allScreenshots,
    };
  },

  async processPendingScreenshots(): Promise<{ processed: boolean; screenshotId?: string; category?: string }> {
    return request<{ processed: boolean; screenshotId?: string; category?: string }>('/screenshots/process-pending', {
      method: 'POST',
    });
  },

  async getScreenshots(category?: string, status?: string): Promise<{ screenshots: Screenshot[]; total: number }> {
    const params = new URLSearchParams();
    if (category && category !== 'all') params.set('category', category);
    if (status && status !== 'all') params.set('status', status);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return request<{ screenshots: Screenshot[]; total: number }>(`/screenshots${qs}`);
  },

  async getScreenshotDetails(id: string): Promise<{
    screenshot: Screenshot;
    messages: ExtractedMessage[];
    game_result: GameResult | null;
  }> {
    return request<{
      screenshot: Screenshot;
      messages: ExtractedMessage[];
      game_result: GameResult | null;
    }>(`/screenshots/${id}`);
  },

  getImageUrl(id: string, filename?: string): string {
    const token = getAuthToken();
    const params = new URLSearchParams();
    if (token) params.set('token', token);
    if (filename) params.set('filename', filename);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return `${getApiBase()}/screenshots/image/${id}${qs}`;
  },

  async updateMetadata(id: string, updates: { original_filename?: string; name?: string; category?: string; visual_description?: string; tags?: string[] }): Promise<void> {
    await request(`/screenshots/${id}/metadata`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async renameScreenshot(id: string, name: string): Promise<void> {
    await this.updateMetadata(id, { original_filename: name });
  },

  async deleteScreenshot(id: string): Promise<void> {
    await request(`/screenshots/${id}`, {
      method: 'DELETE',
    });
  },

  async reanalyze(id: string): Promise<{
    message: string;
    screenshot: Screenshot;
    messages: ExtractedMessage[];
    game_result: GameResult | null;
  }> {
    return request<{
      message: string;
      screenshot: Screenshot;
      messages: ExtractedMessage[];
      game_result: GameResult | null;
    }>(`/screenshots/${id}/reanalyze`, {
      method: 'POST',
    });
  },

  // Search
  async search(query: string, category?: string): Promise<SearchResponse> {
    return request<SearchResponse>('/search', {
      method: 'POST',
      body: JSON.stringify({ query, category }),
    });
  },

  // Subscriptions & Cloud Membership
  async getSubscriptionPlans(): Promise<{
    currency: string;
    currency_symbol: string;
    plans: SubscriptionPlanDetail[];
    trial_days: number;
    razorpay_key_id: string | null;
    is_live_gateway: boolean;
  }> {
    return request<{
      currency: string;
      currency_symbol: string;
      plans: SubscriptionPlanDetail[];
      trial_days: number;
      razorpay_key_id: string | null;
      is_live_gateway: boolean;
    }>('/subscription/plans');
  },

  async getSubscription(): Promise<{ success: boolean; subscription: SubscriptionInfo }> {
    return request<{ success: boolean; subscription: SubscriptionInfo }>('/subscription/current');
  },

  async startFreeTrial(data: {
    plan: SubscriptionPlan;
    autopay_method: 'upi_autopay' | 'card_mandate';
    vpa?: string;
    bank_name?: string;
    card_last4?: string;
  }): Promise<{
    success: boolean;
    message: string;
    user: User;
    subscription: SubscriptionInfo;
  }> {
    return request<{
      success: boolean;
      message: string;
      user: User;
      subscription: SubscriptionInfo;
    }>('/subscription/start-trial', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async cancelAutopay(): Promise<{ success: boolean; message: string; user: User }> {
    return request<{ success: boolean; message: string; user: User }>('/subscription/cancel-autopay', {
      method: 'POST',
    });
  },

  async upgradeSubscription(plan: SubscriptionPlan = 'pro_annual', paymentMethod = 'card_instant'): Promise<{
    success: boolean;
    message: string;
    user: User;
    subscription: SubscriptionInfo;
  }> {
    return request<{
      success: boolean;
      message: string;
      user: User;
      subscription: SubscriptionInfo;
    }>('/subscription/upgrade', {
      method: 'POST',
      body: JSON.stringify({ plan, payment_method: paymentMethod }),
    });
  },

  async cancelSubscription(): Promise<{ success: boolean; message: string; user: User }> {
    return request<{ success: boolean; message: string; user: User }>('/subscription/cancel-autopay', {
      method: 'POST',
    });
  },

  async restoreSubscription(): Promise<{ success: boolean; message: string; tier?: string; user?: User }> {
    return request<{ success: boolean; message: string; tier?: string; user?: User }>('/subscription/restore', {
      method: 'POST',
    });
  },

  // Razorpay Standard Checkout
  async createRazorpayOrder(data: {
    amount: number;
    currency?: string;
    receipt?: string;
    plan?: string;
    user_id?: string;
    email?: string;
    name?: string;
  }): Promise<{
    success: boolean;
    order_id: string;
    amount: number;
    currency: string;
    key_id: string | null;
  }> {
    return request<{
      success: boolean;
      order_id: string;
      amount: number;
      currency: string;
      key_id: string | null;
    }>('/create-order', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async verifyRazorpayPayment(data: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
    plan?: string;
    user_id?: string;
    email?: string;
  }): Promise<{
    success: boolean;
    message: string;
    order_id?: string;
    payment_id?: string;
    user?: User;
  }> {
    return request<{
      success: boolean;
      message: string;
      order_id?: string;
      payment_id?: string;
      user?: User;
    }>('/verify-payment', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Test Benchmark Seeding
  async seedBenchmarkData(): Promise<{ message: string; seeded_screenshots: string[] }> {
    return request<{ message: string; seeded_screenshots: string[] }>('/test-data/seed', {
      method: 'POST',
    });
  },

  // Spend & Receipt Radar (Paid Feature)
  async getSpendRadar(): Promise<SpendRadarResponse> {
    return request<SpendRadarResponse>('/screenshots/spend-radar');
  },

  // Self-Destructing Expiring Safe Share Links (Paid Feature)
  async createSafeShareLink(data: {
    screenshot_id: string;
    title?: string;
    image_data: string;
    expires_in_hours?: number;
    max_views?: number | null;
    redacted_count?: number;
  }): Promise<SafeShareLinkItem> {
    return request<SafeShareLinkItem>('/screenshots/safe-links', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getSafeShareLinks(): Promise<{ links: SafeShareLinkItem[] }> {
    return request<{ links: SafeShareLinkItem[] }>('/screenshots/safe-links');
  },

  async revokeSafeShareLink(token: string): Promise<{ success: boolean }> {
    return request<{ success: boolean }>(`/screenshots/safe-links/${encodeURIComponent(token)}`, {
      method: 'DELETE',
    });
  },

  async getPublicSafeShare(token: string): Promise<PublicSafeSharePayload> {
    const apiBase = getApiBase();
    const res = await fetch(`${apiBase}/screenshots/safe-links/public/${encodeURIComponent(token)}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err: any = new Error(body.error || 'Safe Share link unavailable');
      err.status = res.status;
      err.linkStatus = body.status || 'expired';
      throw err;
    }
    return body as PublicSafeSharePayload;
  },
};
