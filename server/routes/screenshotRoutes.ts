import { Router, Response } from 'express';
import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { db } from '../db';
import { answerImageQuestion, analyzeScreenshot, generateSmartCoachInsights, detectAiRedactTargets } from '../services/ai/gemini';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { enqueueScreenshotJob, processScreenshotDirectly } from '../services/processingQueue';
import { generateTextEmbedding, computeCosineSimilarity } from '../services/ai/embeddings';
import { ensureWebCompatibleImage, isHeicFormat, detectImageMimeType } from '../utils/imageConverter';
import { detectDuplicateGroups, cleanSubstantiveOcr, computeTokenJaccard, computeBigramDice } from '../services/duplicateDetector';
import { detectThreadGroups, extractVaultDigest, detectClutterCandidates } from '../services/vaultIntelligence';
import { buildSpendRadar } from '../services/spendRadarService';
import { getUserPlanAccess, requirePaidAccess } from '../utils/planAccess';
import { classifyImagePrecisely } from '../services/ai/classifier';

const router = Router();

const isVercel = Boolean(process.env.VERCEL);
const UPLOADS_BASE = isVercel
  ? path.resolve('/tmp', 'recall-uploads')
  : path.resolve(process.cwd(), process.env.STORAGE_PATH || './uploads');

function resolveSafeUploadPath(storageKey: string): string | null {
  if (!storageKey || typeof storageKey !== 'string') return null;
  const resolved = path.resolve(UPLOADS_BASE, storageKey);
  const baseWithSep = UPLOADS_BASE.endsWith(path.sep) ? UPLOADS_BASE : UPLOADS_BASE + path.sep;
  if (resolved !== UPLOADS_BASE && !resolved.startsWith(baseWithSep)) {
    return null;
  }
  return resolved;
}

const VALID_CATEGORIES = new Set(['unprocessed', 'chat', 'game', 'product', 'poster_document', 'other']);

try {
  if (!fs.existsSync(UPLOADS_BASE)) {
    fs.mkdirSync(UPLOADS_BASE, { recursive: true });
  }
} catch (e) {
  console.warn('Could not initialize UPLOADS_BASE:', e);
}

// Multer Storage Configuration
const storage = multer.diskStorage({
  destination: (req: any, _file, cb) => {
    try {
      const userId = req.user?.id || 'anonymous';
      const userDir = path.join(UPLOADS_BASE, userId);
      if (!fs.existsSync(userDir)) {
        fs.mkdirSync(userDir, { recursive: true });
      }
      cb(null, userDir);
    } catch (err: any) {
      cb(err, UPLOADS_BASE);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.png';
    const uniqueName = `sc_${Date.now()}_${Math.random().toString(36).substring(2, 9)}${ext}`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 35 * 1024 * 1024, files: 50 }, // 35 MB per file, up to 50 files
  fileFilter: (_req, file, cb) => {
    const isImageExt = /\.(png|jpe?g|webp|gif|heic|heif|svg)$/i.test(file.originalname || '');
    if (file.mimetype.startsWith('image/') || isImageExt) {
      cb(null, true);
    } else {
      cb(new Error('Only image files (PNG, JPG, WEBP, HEIC, SVG) are supported'));
    }
  },
});

// 1. Upload Screenshots (Single or Multiple, up to 50 per batch)
router.post(
  '/upload',
  authMiddleware,
  upload.array('screenshots', 50),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      // Safety: ensure FK constraints stay OFF across serverless cold starts
      try { db.exec('PRAGMA foreign_keys = OFF;'); } catch {}

      const files = req.files as Express.Multer.File[];
      if (!files || files.length === 0) {
        res.status(400).json({ error: 'No screenshot files uploaded' });
        return;
      }

      const userId = req.user!.id;
      const createdScreenshots = [];

      // Ensure user record exists before inserting screenshots
      try {
        const checkUser = db.prepare('SELECT id FROM users WHERE id = ?');
        const userExists = await checkUser.get(userId);
        if (!userExists) {
          const email = req.user?.email || `${userId}@recall.local`;
          const existingByEmail = (await db.prepare('SELECT id FROM users WHERE email = ?').get(email)) as any;
          if (existingByEmail) {
            try {
              await db.prepare('UPDATE screenshots SET user_id = ? WHERE user_id = ?').run(userId, existingByEmail.id);
              await db.prepare('UPDATE extracted_messages SET user_id = ? WHERE user_id = ?').run(userId, existingByEmail.id);
              await db.prepare('UPDATE game_results SET user_id = ? WHERE user_id = ?').run(userId, existingByEmail.id);
            } catch {}
            await db.prepare('UPDATE users SET id = ? WHERE email = ?').run(userId, email);
          } else {
            await db.prepare(`
              INSERT OR REPLACE INTO users (id, email, password_hash, name, is_verified, created_at)
              VALUES (?, ?, '', ?, 1, ?)
            `).run(userId, email, req.user?.name || 'Recall User', new Date().toISOString());
          }
        }
      } catch (safetyErr) {
        console.warn('Safety user check in upload:', safetyErr);
      }

      // Enforce Tier Screenshot Vault Quota (50 for free, 500 for basic, unlimited for pro)
      const userRow = (await db.prepare('SELECT subscription_tier FROM users WHERE id = ?').get(userId)) as any;
      const userTier = userRow?.subscription_tier || 'free';
      const isPro = userTier === 'pro';
      const isBasic = userTier === 'basic';
      if (!isPro) {
        const countRow = (await db.prepare('SELECT COUNT(*) as total FROM screenshots WHERE user_id = ?').get(userId)) as any;
        const currentCount = Number(countRow?.total || 0);
        const vaultLimit = isBasic ? 500 : 50;
        if (currentCount + files.length > vaultLimit) {
          res.status(403).json({
            error: `${isBasic ? 'Basic' : 'Free'} vault storage limit reached (${currentCount}/${vaultLimit} screenshots). Upgrade to Recall ${isBasic ? 'Pro' : 'Basic or Pro'} for more storage.`,
            code: 'UPGRADE_REQUIRED',
            current_count: currentCount,
            limit: vaultLimit,
          });
          return;
        }
      }

      for (const file of files) {
        const screenshotId = `sc_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const storageKey = path.join(userId, file.filename).replace(/\\/g, '/');
        const now = new Date().toISOString();

        let effectiveMime = file.mimetype || 'image/jpeg';
        let effectiveFilename = file.originalname;
        let effectiveSize = file.size;
        let base64Data: string | null = null;
        try {
          if (file.path && fs.existsSync(file.path)) {
            const rawBuffer = fs.readFileSync(file.path);
            const normalized = await ensureWebCompatibleImage(
              rawBuffer,
              file.mimetype,
              file.originalname
            );
            effectiveMime = normalized.mimeType;
            effectiveFilename = normalized.filename;
            effectiveSize = normalized.buffer.length;
            if (normalized.converted) {
              fs.writeFileSync(file.path, normalized.buffer);
              file.mimetype = normalized.mimeType;
              file.size = normalized.buffer.length;
            }
            base64Data = normalized.buffer.toString('base64');
          }
        } catch (e) {
          console.warn('Could not read/normalize image file for storage:', e);
        }

        // Unprocessed initial state: Category and thread badges are strictly awarded ONLY after AI vision analysis completes
        const initialCategory = 'unprocessed';

        const insertStmt = db.prepare(`
          INSERT INTO screenshots (
            id, user_id, storage_key, original_filename, mime_type, width, height, file_size,
            captured_at, uploaded_at, category, processing_status, processing_error,
            ocr_text, visual_description, text_embedding, tags, image_data, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        await insertStmt.run(
          screenshotId,
          userId,
          storageKey,
          effectiveFilename,
          effectiveMime,
          null, // width (optional)
          null, // height (optional)
          effectiveSize,
          now,
          now,
          initialCategory,
          'queued',
          null,
          '',
          '',
          null,
          '[]',
          base64Data,
          now,
          now
        );

        createdScreenshots.push({
          id: screenshotId,
          filename: effectiveFilename,
          storage_key: storageKey,
          category: initialCategory,
          status: 'queued',
        });
      }

      // Queue background AI vision indexing without blocking the upload HTTP response
      if (!isVercel) {
        for (const item of createdScreenshots) {
          try {
            const matchFile = files.find(f => path.join(userId, f.filename).replace(/\\/g, '/') === item.storage_key);
            enqueueScreenshotJob({
              screenshotId: item.id,
              userId,
              storageKey: item.storage_key,
              mimeType: matchFile?.mimetype || 'image/jpeg',
              originalFilename: item.filename,
            });
          } catch {}
        }
      }

      res.status(201).json({
        message: `Uploaded ${createdScreenshots.length} screenshot${createdScreenshots.length === 1 ? '' : 's'}. AI indexing running in background.`,
        screenshots: createdScreenshots,
      });
    } catch (err: any) {
      console.error('Upload handler error:', err);
      res.status(500).json({ error: err.message || 'Failed to upload screenshot' });
    }
  }
);

// 2. List Screenshots for Authenticated User (Excludes heavy image_data for fast <10ms response & avoids Vercel 4.5MB payload limit)
router.get('/', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email;
    const category = req.query.category as string | undefined;
    const status = req.query.status as string | undefined;

    let sql = `
      SELECT 
        id, user_id, storage_key, original_filename, mime_type, width, height, file_size,
        captured_at, uploaded_at, category, processing_status, processing_error,
        ocr_text, visual_description, text_embedding, tags, created_at, updated_at
      FROM screenshots 
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `;
    const params: any[] = [userId, userEmail || userId];

    if (category && category !== 'all') {
      sql += ' AND category = ?';
      params.push(category);
    }

    if (status && status !== 'all') {
      sql += ' AND processing_status = ?';
      params.push(status);
    }

    sql += ' ORDER BY uploaded_at DESC';

    const stmt = db.prepare(sql);
    const rows = (await stmt.all(...params)) as any[];

    // Parse JSON tags
    const screenshots = rows.map(r => ({
      ...r,
      tags: r.tags ? JSON.parse(r.tags) : [],
    }));

    res.json({ screenshots, total: screenshots.length });
  } catch (err: any) {
    console.error('List screenshots error:', err);
    res.status(500).json({ error: 'Failed to retrieve screenshots' });
  }
});

function safeJsonArray(raw: any): any[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Vault Insights & Near-Duplicate Radar (registered before GET /:id)
router.get('/insights/summary', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;

    const rows = (await db.prepare(`
      SELECT id, original_filename, file_size, uploaded_at, category, ocr_text, visual_description, text_embedding, tags
      FROM screenshots
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
      ORDER BY uploaded_at DESC
    `).all(userId, userEmail)) as any[];

    const gameRows = (await db.prepare(`
      SELECT kills, rank, damage
      FROM game_results
      WHERE screenshot_id IN (
        SELECT id FROM screenshots WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
      )
    `).all(userId, userEmail)) as any[];

    const category_counts: Record<string, number> = {
      chat: 0,
      game: 0,
      product: 0,
      poster_document: 0,
      other: 0,
    };

    const TRACKED_COLORS = ['black', 'blue', 'white', 'red', 'green', 'yellow', 'pink', 'purple', 'grey', 'orange', 'brown'];
    const colorCounts = new Map<string, number>();

    const parsedItems = rows.map((r) => {
      const cat = r.category || 'other';
      category_counts[cat] = (category_counts[cat] || 0) + 1;
      const tags = safeJsonArray(r.tags).map((t: any) => String(t).toLowerCase());
      const desc = `${r.visual_description || ''} ${tags.join(' ')}`.toLowerCase();
      for (const c of TRACKED_COLORS) {
        if (new RegExp(`\\b${c}\\b`, 'i').test(desc)) {
          colorCounts.set(c, (colorCounts.get(c) || 0) + 1);
        }
      }
      return {
        ...r,
        parsedTags: tags,
        embedding: safeJsonArray(r.text_embedding) as number[],
      };
    });

    const top_colors = Array.from(colorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([color, count]) => ({ color, count }));

    let total_kills = 0;
    let best_kills = 0;
    let chicken_dinners = 0;
    for (const g of gameRows) {
      const k = Number(g.kills) || 0;
      total_kills += k;
      if (k > best_kills) best_kills = k;
      if (typeof g.rank === 'string' && /#?1\b|chicken|winner/i.test(g.rank)) {
        chicken_dinners++;
      }
    }

    // High-precision AI-assisted & multi-signal near-duplicate detection
    const duplicate_groups = await detectDuplicateGroups(parsedItems, { enableAiVerification: true });

    res.json({
      total: rows.length,
      category_counts,
      gaming: {
        matches: gameRows.length,
        total_kills,
        best_kills,
        chicken_dinners,
      },
      top_colors,
      duplicate_groups,
      duplicate_count: duplicate_groups.reduce((sum, g) => sum + g.duplicates.length, 0),
    });
  } catch (err: any) {
    console.error('Insights summary error:', err);
    res.status(500).json({ error: 'Failed to compute vault insights' });
  }
});

// 2b. Batch Clean Duplicates
router.post('/duplicates/clean', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;
    const { ids } = req.body;

    const userRow = (await db.prepare('SELECT subscription_tier FROM users WHERE id = ?').get(userId)) as any;
    const isPro = userRow?.subscription_tier === 'pro';
    if (!isPro) {
      res.status(403).json({
        error: '1-Tap AI Duplicate Cleanup is exclusive to Recall Pro subscribers.',
        code: 'UPGRADE_REQUIRED',
      });
      return;
    }

    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'No duplicate IDs provided for cleanup' });
      return;
    }

    let deletedCount = 0;
    for (const id of ids) {
      const getScreenshot = db.prepare(`
        SELECT storage_key FROM screenshots 
        WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
      `);
      const row = (await getScreenshot.get(id, userId, userEmail)) as any;
      if (!row) continue;

      await db.prepare('DELETE FROM screenshots WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != \'\')))').run(id, userId, userEmail);
      await db.prepare('DELETE FROM extracted_messages WHERE screenshot_id = ?').run(id);
      await db.prepare('DELETE FROM game_results WHERE screenshot_id = ?').run(id);
      try {
        await db.prepare('DELETE FROM screenshots_fts WHERE screenshot_id = ?').run(id);
      } catch {}

      if (row.storage_key) {
        try {
          const filePath = resolveSafeUploadPath(row.storage_key);
          if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {}
      }
      deletedCount++;
    }

    res.json({ success: true, deleted: deletedCount });
  } catch (err: any) {
    console.error('Batch clean duplicates error:', err);
    res.status(500).json({ error: 'Failed to clean duplicate screenshots' });
  }
});

// 2c. Get Stitched Conversation Threads
router.get('/threads', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;

    const screenshots = (await db.prepare(`
      SELECT 
        id, user_id, storage_key, original_filename, mime_type, width, height, file_size,
        captured_at, uploaded_at, category, processing_status, ocr_text, visual_description, created_at
      FROM screenshots
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
        AND processing_status = 'ready'
      ORDER BY created_at ASC
    `).all(userId, userEmail)) as any[];

    const messages = (await db.prepare(`
      SELECT id, screenshot_id, sequence_number, message_text, sender_side, sender_label
      FROM extracted_messages
      WHERE user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != ''))
      ORDER BY screenshot_id, sequence_number ASC
    `).all(userId, userEmail)) as any[];

    const threadGroups = await detectThreadGroups(screenshots, messages);
    res.json({ threads: threadGroups });
  } catch (err: any) {
    console.error('Fetch threads error:', err);
    res.status(500).json({ error: 'Failed to detect conversation threads' });
  }
});

// 2d. Get Proactive Vault Digest (Expiring coupons, upcoming events, pending bills) — Paid Feature
router.get('/digest', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;
    const access = await getUserPlanAccess(userId);
    if (!requirePaidAccess(res, access, 'Time-Aware Expiry & Vault Digest')) return;

    const screenshots = (await db.prepare(`
      SELECT 
        id, original_filename, file_size, uploaded_at, captured_at, category, ocr_text, visual_description, created_at
      FROM screenshots
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
        AND processing_status = 'ready'
      ORDER BY created_at DESC
    `).all(userId, userEmail)) as any[];

    const digest = await extractVaultDigest(screenshots);
    res.json(digest);
  } catch (err: any) {
    console.error('Fetch digest error:', err);
    res.status(500).json({ error: 'Failed to extract vault digest' });
  }
});

// 2d-2. Spend & Receipt Radar — Paid Feature (Basic & Pro)
router.get('/spend-radar', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;
    const access = await getUserPlanAccess(userId);
    if (!requirePaidAccess(res, access, 'Spend & Receipt Radar')) return;

    const screenshots = (await db.prepare(`
      SELECT
        id, original_filename, file_size, uploaded_at, captured_at, category, processing_status, ocr_text, visual_description, created_at
      FROM screenshots
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
        AND processing_status = 'ready'
      ORDER BY created_at DESC
    `).all(userId, userEmail)) as any[];

    const radar = buildSpendRadar(screenshots);
    res.json(radar);
  } catch (err: any) {
    console.error('Spend radar error:', err);
    res.status(500).json({ error: 'Failed to analyze spend & receipts' });
  }
});

// 2d-3. Self-Destructing Expiring Safe Share Links — Paid Feature (Basic & Pro)
router.post('/safe-links', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const access = await getUserPlanAccess(userId);
    if (!requirePaidAccess(res, access, 'Self-Destructing Safe Share Links')) return;

    const { screenshot_id, title, image_data, expires_in_hours = 24, max_views = null, redacted_count = 0 } = req.body || {};

    if (!screenshot_id || typeof image_data !== 'string' || !image_data.startsWith('data:image/')) {
      res.status(400).json({ error: 'Valid sanitized image data is required to create a Safe Share link.' });
      return;
    }

    if (image_data.length > 14 * 1024 * 1024) {
      res.status(413).json({ error: 'Sanitized image is too large for link sharing.' });
      return;
    }

    const parsedMime = image_data.slice(5, image_data.indexOf(';')) || 'image/png';
    const base64Payload = image_data.includes(',') ? image_data.split(',')[1] : image_data;
    const clampedHours = Math.max(1, Math.min(168, Number(expires_in_hours) || 24));
    const expiresAt = new Date(Date.now() + clampedHours * 60 * 60 * 1000).toISOString();
    const parsedMaxViews = max_views === 1 || max_views === '1' ? 1 : max_views ? Math.max(1, Math.min(50, Number(max_views))) : null;
    const token = `ss_${crypto.randomBytes(12).toString('hex')}`;
    const createdAt = new Date().toISOString();

    await db.prepare(`
      INSERT INTO safe_shares (
        id, user_id, screenshot_id, title, image_data, mime_type, expires_at, max_views, view_count, redacted_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      token,
      userId,
      String(screenshot_id),
      typeof title === 'string' ? title.slice(0, 120) : 'Sanitized Memory',
      base64Payload,
      parsedMime,
      expiresAt,
      parsedMaxViews,
      Math.max(0, Number(redacted_count) || 0),
      createdAt
    );

    res.status(201).json({
      id: token,
      share_path: `/share/${token}`,
      expires_at: expiresAt,
      max_views: parsedMaxViews,
      redacted_count: Math.max(0, Number(redacted_count) || 0),
      created_at: createdAt,
    });
  } catch (err: any) {
    console.error('Create safe link error:', err);
    res.status(500).json({ error: 'Failed to create Safe Share link' });
  }
});

router.get('/safe-links', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const access = await getUserPlanAccess(userId);
    if (!requirePaidAccess(res, access, 'Safe Share Link Manager')) return;

    const rows = (await db.prepare(`
      SELECT id, screenshot_id, title, expires_at, max_views, view_count, redacted_count, created_at
      FROM safe_shares
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 30
    `).all(userId)) as any[];

    const nowMs = Date.now();
    const links = rows.map((r) => ({
      ...r,
      share_path: `/share/${r.id}`,
      is_expired: new Date(r.expires_at).getTime() <= nowMs || (r.max_views !== null && r.view_count >= r.max_views),
    }));

    res.json({ links });
  } catch (err: any) {
    console.error('List safe links error:', err);
    res.status(500).json({ error: 'Failed to list Safe Share links' });
  }
});

router.delete('/safe-links/:token', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const access = await getUserPlanAccess(userId);
    if (!requirePaidAccess(res, access, 'Safe Share Link Manager')) return;

    await db.prepare('DELETE FROM safe_shares WHERE id = ? AND user_id = ?').run(req.params.token, userId);
    res.json({ success: true });
  } catch (err: any) {
    console.error('Delete safe link error:', err);
    res.status(500).json({ error: 'Failed to revoke Safe Share link' });
  }
});

// Public Self-Destruct Viewer Endpoint (atomic view increment + auto-purge on limit/expiry)
router.get('/safe-links/public/:token', async (req, res: Response): Promise<void> => {
  try {
    const { token } = req.params;
    if (!token || !/^ss_[a-f0-9]{16,40}$/i.test(token)) {
      res.status(404).json({ error: 'Safe Share link not found or invalid.' });
      return;
    }

    const row = (await db.prepare(`
      SELECT id, title, image_data, mime_type, expires_at, max_views, view_count, redacted_count, created_at
      FROM safe_shares
      WHERE id = ?
    `).get(token)) as any;

    if (!row) {
      res.status(404).json({ error: 'This Safe Share link does not exist or has already self-destructed.', status: 'burned' });
      return;
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await db.prepare('DELETE FROM safe_shares WHERE id = ?').run(token);
      res.status(410).json({ error: 'This Safe Share link has expired and been permanently purged.', status: 'expired' });
      return;
    }

    if (row.max_views !== null && row.view_count >= row.max_views) {
      await db.prepare('DELETE FROM safe_shares WHERE id = ?').run(token);
      res.status(410).json({ error: 'This one-time Safe Share link has already been viewed and burned.', status: 'burned' });
      return;
    }

    // Atomic view count guard to avoid concurrent race reads past max_views
    const updateRes = await db.prepare(`
      UPDATE safe_shares
      SET view_count = view_count + 1
      WHERE id = ? AND (max_views IS NULL OR view_count < max_views)
    `).run(token);

    if (!updateRes || updateRes.changes === 0) {
      res.status(410).json({ error: 'This Safe Share link is no longer available.', status: 'burned' });
      return;
    }

    const newViewCount = Number(row.view_count || 0) + 1;
    const isFinalView = row.max_views !== null && newViewCount >= row.max_views;
    if (isFinalView) {
      try {
        await db.prepare('DELETE FROM safe_shares WHERE id = ?').run(token);
      } catch {}
    }

    res.json({
      id: row.id,
      title: row.title || 'Sanitized Memory',
      image_data: `data:${row.mime_type || 'image/png'};base64,${row.image_data}`,
      expires_at: row.expires_at,
      max_views: row.max_views,
      view_count: newViewCount,
      redacted_count: row.redacted_count || 0,
      is_final_view: isFinalView,
      created_at: row.created_at,
    });
  } catch (err: any) {
    console.error('Public safe link fetch error:', err);
    res.status(500).json({ error: 'Failed to load Safe Share link' });
  }
});

// 2e. Get Smart Clutter Candidates
router.get('/clutter', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;

    const screenshots = (await db.prepare(`
      SELECT 
        id, original_filename, file_size, uploaded_at, captured_at, category, ocr_text, visual_description, created_at
      FROM screenshots
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
      ORDER BY created_at DESC
    `).all(userId, userEmail)) as any[];

    const clutter = await detectClutterCandidates(screenshots);
    res.json({ candidates: clutter });
  } catch (err: any) {
    console.error('Fetch clutter error:', err);
    res.status(500).json({ error: 'Failed to detect clutter candidates' });
  }
});

// 2f. Batch Purge Clutter Screenshots
router.post('/clutter/purge', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;
    const { ids } = req.body;

    const userRow = (await db.prepare('SELECT subscription_tier FROM users WHERE id = ?').get(userId)) as any;
    const isPro = userRow?.subscription_tier === 'pro';
    if (!isPro) {
      res.status(403).json({
        error: 'Smart Declutter Memory Broom is exclusive to Recall Pro subscribers.',
        code: 'UPGRADE_REQUIRED',
      });
      return;
    }

    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'No IDs provided for clutter purge' });
      return;
    }

    let purgedCount = 0;
    for (const id of ids) {
      const row = (await db.prepare(`
        SELECT storage_key FROM screenshots
        WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
      `).get(id, userId, userEmail)) as any;

      if (!row) continue;

      if (row.storage_key) {
        try {
          const filePath = resolveSafeUploadPath(row.storage_key);
          if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {}
      }

      await db.prepare('DELETE FROM screenshots WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != \'\')))').run(id, userId, userEmail);
      try {
        await db.prepare('DELETE FROM screenshots_fts WHERE screenshot_id = ?').run(id);
      } catch {}

      purgedCount++;
    }

    res.json({ success: true, purged: purgedCount });
  } catch (err: any) {
    console.error('Clutter purge error:', err);
    res.status(500).json({ error: 'Failed to purge clutter screenshots' });
  }
});

// 3. Get Single Screenshot with Extracted Messages & Game Stats
router.get('/:id', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email;
    const { id } = req.params;

    const getScreenshot = db.prepare(`
      SELECT 
        id, user_id, storage_key, original_filename, mime_type, width, height, file_size,
        captured_at, uploaded_at, category, processing_status, processing_error,
        ocr_text, visual_description, text_embedding, tags, created_at, updated_at
      FROM screenshots 
      WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `);
    let screenshot = (await getScreenshot.get(id, userId, userEmail || userId)) as any;

    if (!screenshot) {
      res.status(404).json({ error: 'Screenshot not found or access denied' });
      return;
    }

    // Auto-analyze on-demand if status is still processing or visual description is missing
    if (screenshot.processing_status === 'processing' || !screenshot.visual_description) {
      try {
        await processScreenshotDirectly(
          screenshot.id,
          screenshot.user_id,
          screenshot.storage_key,
          screenshot.mime_type,
          screenshot.original_filename
        );
        screenshot = (await getScreenshot.get(id, userId, userEmail || userId)) as any;
      } catch (autoErr) {
        console.warn('Auto-processing on detail retrieval notice:', autoErr);
      }
    }

    const getMessages = db.prepare(`
      SELECT * FROM extracted_messages 
      WHERE screenshot_id = ? 
      ORDER BY sequence_number ASC
    `);
    const messages = (await getMessages.all(id)) as any[];

    const getGame = db.prepare('SELECT * FROM game_results WHERE screenshot_id = ?');
    const game = (await getGame.get(id)) as any;

    res.json({
      screenshot: {
        ...screenshot,
        tags: screenshot.tags ? JSON.parse(screenshot.tags) : [],
      },
      messages: messages.map(m => ({
        ...m,
        bounding_box: m.bounding_box ? JSON.parse(m.bounding_box) : null,
      })),
      game_result: game || null,
    });
  } catch (err: any) {
    console.error('Get screenshot details error:', err);
    res.status(500).json({ error: 'Failed to retrieve screenshot details' });
  }
});

// 4. Secure Private Image Streaming (Token Authenticated, non-public cache & nosniff)
router.get('/image/:id', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email;
    const { id } = req.params;

    const getScreenshot = db.prepare(`
      SELECT original_filename, storage_key, mime_type, image_data 
      FROM screenshots 
      WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `);
    const row = (await getScreenshot.get(id, userId, userEmail || userId)) as any;

    if (!row) {
      res.status(404).json({ error: 'Image not found or access denied' });
      return;
    }

    const requestedFilename = typeof req.query.filename === 'string' && req.query.filename.trim()
      ? req.query.filename.trim()
      : (row.original_filename || `screenshot-${id}.png`);
    const cleanFilename = requestedFilename.replace(/["\r\n]/g, '');

    const fullPath = resolveSafeUploadPath(row.storage_key);
    let imgBuffer: Buffer | null = null;
    if (fullPath && fs.existsSync(fullPath)) {
      imgBuffer = fs.readFileSync(fullPath);
    } else if (row.image_data) {
      imgBuffer = Buffer.from(row.image_data, 'base64');
    }

    if (!imgBuffer) {
      res.status(404).json({ error: 'Image file does not exist on disk' });
      return;
    }

    // Self-heal legacy HEIC/HEIF images on-the-fly so non-Safari browsers always render them cleanly
    if (isHeicFormat(imgBuffer, row.mime_type)) {
      try {
        const converted = await ensureWebCompatibleImage(imgBuffer, row.mime_type);
        imgBuffer = converted.buffer;
        if (fullPath && fs.existsSync(fullPath)) {
          try {
            fs.writeFileSync(fullPath, converted.buffer);
          } catch {}
        }
        try {
          await db
            .prepare('UPDATE screenshots SET mime_type = ?, file_size = ?, image_data = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .run(
              converted.mimeType,
              converted.buffer.length,
              converted.buffer.toString('base64'),
              new Date().toISOString(),
              id,
              userId
            );
        } catch (persistErr) {
          console.warn('Could not persist converted JPEG back to DB:', persistErr);
        }
        res.setHeader('Content-Type', converted.mimeType);
        res.setHeader('Content-Disposition', `inline; filename="${cleanFilename}"; filename*=UTF-8''${encodeURIComponent(cleanFilename)}`);
        res.setHeader('Cache-Control', 'private, max-age=3600, no-transform');
        res.send(converted.buffer);
        return;
      } catch (convErr) {
        console.error('On-the-fly HEIC conversion failed:', convErr);
      }
    }

    const contentType = detectImageMimeType(imgBuffer, row.mime_type);
    if (contentType.includes('svg')) {
      res.setHeader('Content-Security-Policy', 'sandbox');
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${cleanFilename}"; filename*=UTF-8''${encodeURIComponent(cleanFilename)}`);
    res.setHeader('Cache-Control', 'private, max-age=3600, no-transform');
    res.send(imgBuffer);
  } catch (err: any) {
    console.error('Image streaming error:', err);
    res.status(500).json({ error: 'Failed to stream image' });
  }
});

// 5. Update Editable Metadata (User Corrections)
router.patch('/:id/metadata', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email;
    const { id } = req.params;
    const { name, original_filename, category, visual_description, tags } = req.body;
    const newFilename = (name || original_filename || '').trim() || null;

    const getScreenshot = db.prepare(`
      SELECT id, user_id FROM screenshots 
      WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `);
    const existing = (await getScreenshot.get(id, userId, userEmail || userId)) as any;

    if (!existing) {
      res.status(404).json({ error: 'Screenshot not found or access denied' });
      return;
    }

    const safeCategory = category && VALID_CATEGORIES.has(String(category)) ? String(category) : null;

    const updateStmt = db.prepare(`
      UPDATE screenshots 
      SET 
        original_filename = COALESCE(?, original_filename),
        category = COALESCE(?, category),
        visual_description = COALESCE(?, visual_description),
        tags = COALESCE(?, tags),
        updated_at = ?
      WHERE id = ? AND user_id = ?
    `);

    await updateStmt.run(
      newFilename,
      safeCategory,
      visual_description || null,
      Array.isArray(tags) ? JSON.stringify(tags.slice(0, 30)) : null,
      new Date().toISOString(),
      id,
      existing.user_id
    );

    res.json({ message: 'Metadata updated successfully', original_filename: newFilename });
  } catch (err: any) {
    console.error('Update metadata error:', err);
    res.status(500).json({ error: 'Failed to update metadata' });
  }
});

// 6. Delete Screenshot & All Derived Records (Strict Cascade)
router.delete('/:id', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email;
    const { id } = req.params;

    const getScreenshot = db.prepare(`
      SELECT storage_key FROM screenshots 
      WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `);
    const row = (await getScreenshot.get(id, userId, userEmail || userId)) as any;

    if (!row) {
      res.status(404).json({ error: 'Screenshot not found or access denied' });
      return;
    }

    // Delete image file from storage safely
    const fullPath = resolveSafeUploadPath(row.storage_key);
    if (fullPath && fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch (e) {
        console.warn('Could not delete physical file:', e);
      }
    }

    // Delete from DB scoped to owner (including email-matched legacy IDs)
    await db.prepare(`
      DELETE FROM screenshots 
      WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `).run(id, userId, userEmail || userId);
    await db.prepare('DELETE FROM extracted_messages WHERE screenshot_id = ?').run(id);
    await db.prepare('DELETE FROM game_results WHERE screenshot_id = ?').run(id);

    try {
      await db.prepare('DELETE FROM screenshots_fts WHERE screenshot_id = ?').run(id);
    } catch {}

    res.json({ message: 'Screenshot and derived records deleted successfully' });
  } catch (err: any) {
    console.error('Delete screenshot error:', err);
    res.status(500).json({ error: 'Failed to delete screenshot' });
  }
});

// 7. Re-analyze Screenshot with upgraded Gemini 3.5 & Groq AI
router.post('/:id/reanalyze', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const getScreenshot = db.prepare('SELECT * FROM screenshots WHERE id = ? AND user_id = ?');
    const row = (await getScreenshot.get(id, userId)) as any;

    if (!row) {
      res.status(404).json({ error: 'Screenshot not found' });
      return;
    }

    await processScreenshotDirectly(
      id,
      userId,
      row.storage_key,
      row.mime_type,
      row.original_filename,
      row.image_data
    );

    const updated = (await getScreenshot.get(id, userId)) as any;
    const getMessages = db.prepare('SELECT * FROM extracted_messages WHERE screenshot_id = ? ORDER BY sequence_number ASC');
    const messages = (await getMessages.all(id)) as any[];

    const getGame = db.prepare('SELECT * FROM game_results WHERE screenshot_id = ?');
    const game = (await getGame.get(id)) as any;

    res.json({
      message: 'Screenshot re-analyzed successfully',
      screenshot: {
        ...updated,
        tags: updated.tags ? JSON.parse(updated.tags) : [],
      },
      messages: messages.map(m => ({
        ...m,
        bounding_box: m.bounding_box ? JSON.parse(m.bounding_box) : null,
      })),
      game_result: game || null,
    });
  } catch (err: any) {
    console.error('Re-analyze error:', err);
    res.status(500).json({ error: err.message || 'Failed to re-analyze screenshot' });
  }
});

// 8. Process Next Pending Screenshot in the Background
router.post('/process-pending', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email;

    const staleProcessingCutoff = new Date(Date.now() - 20_000).toISOString();
    const getPending = db.prepare(`
      SELECT id, user_id, storage_key, mime_type, original_filename, image_data, processing_status
      FROM screenshots
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
        AND (processing_status = 'queued' OR (processing_status = 'processing' AND updated_at <= ?))
      ORDER BY CASE WHEN processing_status = 'queued' THEN 0 ELSE 1 END, uploaded_at ASC
      LIMIT 1
    `);
    const pending = (await getPending.get(userId, userEmail || userId, staleProcessingCutoff)) as any;

    if (!pending) {
      res.json({ processed: false, message: 'No pending screenshots' });
      return;
    }

    await db.prepare(
      "UPDATE screenshots SET processing_status = 'processing', updated_at = ? WHERE id = ?"
    ).run(new Date().toISOString(), pending.id);

    const fullPath = path.join(UPLOADS_BASE, pending.storage_key);
    const analysis = await analyzeScreenshot(fullPath, pending.mime_type, pending.original_filename, pending.image_data);

    let embedding: number[] = [];
    try {
      const textForEmbedding = `${analysis.visual_description} ${analysis.tags.join(' ')} ${analysis.ocr_text.substring(0, 500)}`;
      embedding = await generateTextEmbedding(textForEmbedding);
    } catch {}

    const now = new Date().toISOString();
    await db.prepare(`
      UPDATE screenshots
      SET category = ?, processing_status = 'ready', ocr_text = ?, visual_description = ?,
          tags = ?, text_embedding = ?, updated_at = ?
      WHERE id = ?
    `).run(
      analysis.category,
      analysis.ocr_text,
      analysis.visual_description,
      JSON.stringify(analysis.tags),
      JSON.stringify(embedding),
      now,
      pending.id
    );

    // Refresh messages
    try {
      await db.prepare('DELETE FROM extracted_messages WHERE screenshot_id = ?').run(pending.id);
      if (analysis.messages && analysis.messages.length > 0) {
        const insertMsg = db.prepare(`
          INSERT INTO extracted_messages (id, screenshot_id, user_id, sequence_number, message_text, sender_side, sender_label, confidence)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const m of analysis.messages) {
          await insertMsg.run(
            `msg_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
            pending.id,
            pending.user_id,
            m.sequence_number,
            m.message_text,
            m.sender_side,
            m.sender_label || null,
            m.confidence
          );
        }
      }
    } catch {}

    // Refresh game results
    try {
      await db.prepare('DELETE FROM game_results WHERE screenshot_id = ?').run(pending.id);
      if (analysis.game_result) {
        const g = analysis.game_result;
        await db.prepare(`
          INSERT INTO game_results (id, screenshot_id, user_id, game_name, mode, map_name, kills, score, rank, damage, match_date, extraction_confidence, raw_extracted_text)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `game_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
          pending.id,
          pending.user_id,
          g.game_name,
          g.mode,
          g.map_name,
          g.kills,
          g.score,
          g.rank,
          g.damage,
          g.match_date,
          g.extraction_confidence,
          g.raw_extracted_text
        );
      }
    } catch {}

    // Refresh FTS
    try {
      await db.prepare('DELETE FROM screenshots_fts WHERE screenshot_id = ?').run(pending.id);
      await db.prepare(`
        INSERT INTO screenshots_fts (screenshot_id, user_id, ocr_text, visual_description, tags, category)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        pending.id,
        pending.user_id,
        analysis.ocr_text || '',
        analysis.visual_description || '',
        (analysis.tags || []).join(' '),
        analysis.category
      );
    } catch {}

    res.json({ processed: true, screenshotId: pending.id, category: analysis.category });
  } catch (err: any) {
    console.error('Process pending error:', err);
    res.status(500).json({ error: 'Failed to process pending screenshot' });
  }
});

// Conversational AI Chat / Visual Q&A on a specific photo or screenshot ("Memory Lens")
const handleImageChat = async (req: AuthRequest, res: any) => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user!.email || '';

    let question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    let history: Array<{ role: 'user' | 'assistant'; text: string }> = [];

    if (Array.isArray(req.body?.messages) && req.body.messages.length > 0) {
      const validMsgs = req.body.messages.filter((m: any) => m && typeof m.text === 'string' && m.text.trim());
      if (!question && validMsgs.length > 0) {
        const lastMsg = validMsgs[validMsgs.length - 1];
        if (lastMsg.role === 'user') {
          question = lastMsg.text.trim();
          history = validMsgs.slice(0, -1).map((m: any) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            text: m.text.trim(),
          }));
        }
      } else {
        history = validMsgs.map((m: any) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          text: m.text.trim(),
        }));
      }
    } else if (Array.isArray(req.body?.history)) {
      history = req.body.history
        .map((m: any) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          text: String(m.text || m.content || '').trim(),
        }))
        .filter((m: any) => m.text);
    }

    if (!question) {
      res.status(400).json({ error: 'Question or message is required' });
      return;
    }

    const row = (await db.prepare(`
      SELECT * FROM screenshots
      WHERE id = ?
        AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `).get(req.params.id, userId, userEmail)) as any;

    if (!row) {
      res.status(404).json({ error: 'Screenshot not found' });
      return;
    }

    // Subscription Check: Daily AI Queries (5 for free, 25 for basic, unlimited for pro)
    const userRow = (await db.prepare('SELECT subscription_tier, ai_queries_today, ai_queries_reset_at FROM users WHERE id = ?').get(userId)) as any;
    const userTier = userRow?.subscription_tier || 'free';
    const isPro = userTier === 'pro';
    const isBasic = userTier === 'basic';
    if (!isPro) {
      const todayStr = new Date().toISOString().slice(0, 10);
      let queriesToday = Number(userRow?.ai_queries_today || 0);
      if (userRow?.ai_queries_reset_at !== todayStr) {
        queriesToday = 0;
        await db.prepare('UPDATE users SET ai_queries_today = 0, ai_queries_reset_at = ? WHERE id = ?').run(todayStr, userId);
      }
      const dailyAiLimit = isBasic ? 25 : 5;
      if (queriesToday >= dailyAiLimit) {
        res.status(403).json({
          error: `Daily ${isBasic ? 'Basic' : 'Free'} AI question limit reached (${dailyAiLimit}/${dailyAiLimit}). Upgrade to Recall ${isBasic ? 'Pro for unlimited conversational AI and precision lookups.' : 'Basic (25/day) or Pro (unlimited).'}`,
          code: 'UPGRADE_REQUIRED',
          queries_today: queriesToday,
          limit: dailyAiLimit,
        });
        return;
      }
      await db.prepare('UPDATE users SET ai_queries_today = ai_queries_today + 1 WHERE id = ?').run(userId);
    }

    let parsedTags: string[] = [];
    if (Array.isArray(row.tags)) {
      parsedTags = row.tags;
    } else if (typeof row.tags === 'string') {
      try {
        const parsed = JSON.parse(row.tags);
        if (Array.isArray(parsed)) parsedTags = parsed;
      } catch {}
    }

    const filePath = path.join(UPLOADS_BASE, row.storage_key);
    const result = await answerImageQuestion(
      filePath,
      row.mime_type,
      row.original_filename,
      row.image_data,
      {
        visual_description: row.visual_description || '',
        ocr_text: row.ocr_text || '',
        tags: parsedTags,
      },
      question,
      history
    );

    res.json({
      screenshot_id: row.id,
      question,
      answer: result.answer,
      provider: result.provider,
    });
  } catch (err: any) {
    console.error('Image AI Chat error:', err);
    res.status(500).json({ error: 'Failed to chat with AI about this image', details: err.message });
  }
};

router.post('/:id/ask', authMiddleware, handleImageChat);
router.post('/:id/chat', authMiddleware, handleImageChat);

// Prompt-Guided AI Redaction: Locates exact coordinates matching the user's redaction instruction
router.post('/:id/ai-redact', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user!.email || '';
    const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
    const ocrWords = Array.isArray(req.body?.ocrWords) ? req.body.ocrWords : [];

    if (!instruction) {
      res.status(400).json({ error: 'Redaction instruction is required' });
      return;
    }

    const row = (await db.prepare(`
      SELECT * FROM screenshots
      WHERE id = ?
        AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `).get(req.params.id, userId, userEmail)) as any;

    if (!row) {
      res.status(404).json({ error: 'Screenshot not found' });
      return;
    }

    const filePath = path.join(UPLOADS_BASE, row.storage_key);
    const result = await detectAiRedactTargets(
      filePath,
      row.mime_type,
      row.original_filename,
      row.image_data,
      instruction,
      ocrWords
    );

    res.json({
      screenshot_id: row.id,
      instruction,
      targets: result.targets,
      summary: result.summary,
      provider: result.provider,
    });
  } catch (err: any) {
    console.error('AI redact error:', err);
    res.status(500).json({ error: 'Failed to locate redaction targets', details: err.message });
  }
});

// Upgrade Vision Index: Batch re-analyze existing screenshots with AI Vision & assign precise categories
router.post('/batch/reanalyze-all', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user!.email || '';

    const rows = (await db.prepare(`
      SELECT id, user_id, storage_key, mime_type, original_filename, image_data, ocr_text, visual_description, tags, category
      FROM screenshots
      WHERE user_id = ?
         OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != ''))
      ORDER BY created_at DESC
      LIMIT 100
    `).all(userId, userEmail)) as any[];

    let upgraded = 0;
    let failed = 0;

    for (const row of rows) {
      try {
        // If image has missing or fallback visual description, run full multimodal AI vision
        const needsFullVision =
          !row.visual_description ||
          row.visual_description.includes('No visual content') ||
          row.visual_description.includes('filename alone') ||
          row.processing_status === 'processing';

        if (needsFullVision && row.image_data) {
          await processScreenshotDirectly(
            row.id,
            row.user_id,
            row.storage_key,
            row.mime_type,
            row.original_filename,
            row.image_data || undefined
          );
        } else {
          // Re-evaluate precise category using all available cues
          const precise = classifyImagePrecisely({
            category: row.category,
            ocr_text: row.ocr_text,
            visual_description: row.visual_description,
            tags: row.tags,
            original_filename: row.original_filename,
          });

          await db.prepare(`
            UPDATE screenshots
            SET category = ?, updated_at = ?
            WHERE id = ?
          `).run(precise, new Date().toISOString(), row.id);
        }
        upgraded++;
      } catch (e) {
        console.warn(`Batch reanalyze skipped ${row.id}:`, e);
        failed++;
      }
    }

    res.json({
      total: rows.length,
      upgraded,
      failed,
      message: `AI Vision analyzed and precisely categorized ${upgraded} image(s).`,
    });
  } catch (err: any) {
    console.error('Batch reanalyze error:', err);
    res.status(500).json({ error: 'Failed to upgrade vision index', details: err.message });
  }
});

// Fast AI Category Sync: Re-computes precise categories for all screenshots based on visual & OCR intelligence
router.post('/batch/classify-all', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user!.email || '';

    const rows = (await db.prepare(`
      SELECT id, original_filename, category, ocr_text, visual_description, tags
      FROM screenshots
      WHERE user_id = ?
         OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != ''))
      ORDER BY created_at DESC
    `).all(userId, userEmail)) as any[];

    let updated = 0;
    for (const row of rows) {
      const precise = classifyImagePrecisely({
        category: row.category,
        ocr_text: row.ocr_text,
        visual_description: row.visual_description,
        tags: row.tags,
        original_filename: row.original_filename,
      });

      if (precise !== row.category) {
        await db.prepare('UPDATE screenshots SET category = ?, updated_at = ? WHERE id = ?').run(
          precise,
          new Date().toISOString(),
          row.id
        );
        updated++;
      }
    }

    res.json({
      total: rows.length,
      updated,
      message: `Precisely classified ${updated} of ${rows.length} image(s).`,
    });
  } catch (err: any) {
    console.error('Batch classify error:', err);
    res.status(500).json({ error: 'Failed to classify screenshots', details: err.message });
  }
});

// Find Visually & Semantically Similar Memories
router.get('/:id/similar', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;
    const { id } = req.params;

    const rows = (await db.prepare(`
      SELECT id, original_filename, mime_type, file_size, uploaded_at, category, processing_status, ocr_text, visual_description, text_embedding, tags, created_at, updated_at, storage_key
      FROM screenshots
      WHERE (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `).all(userId, userEmail)) as any[];

    const target = rows.find((r) => r.id === id);
    if (!target) {
      res.status(404).json({ error: 'Screenshot not found' });
      return;
    }

    const targetTags = new Set(safeJsonArray(target.tags).map((t: any) => String(t).toLowerCase()));
    const targetEmb = safeJsonArray(target.text_embedding) as number[];
    const targetWords = new Set(
      (target.visual_description || '')
        .toLowerCase()
        .replace(/[^\w\s]/g, ' ')
        .split(/\s+/)
        .filter((w: string) => w.length > 3)
    );

    const candidates = rows
      .filter((r) => r.id !== id)
      .map((r) => {
        const candTags = safeJsonArray(r.tags).map((t: any) => String(t).toLowerCase());
        const candEmb = safeJsonArray(r.text_embedding) as number[];
        const embSim = computeCosineSimilarity(targetEmb, candEmb);
        const shared_tags = candTags.filter((t: string) => targetTags.has(t));
        const tagUnion = new Set([...targetTags, ...candTags]).size;
        const tagJaccard = tagUnion > 0 ? shared_tags.length / tagUnion : 0;

        let wordOverlap = 0;
        const candDesc = (r.visual_description || '').toLowerCase();
        targetWords.forEach((w) => {
          if (candDesc.includes(w)) wordOverlap++;
        });
        const descSim = targetWords.size > 0 ? wordOverlap / targetWords.size : 0;
        const catBonus = r.category === target.category ? 0.08 : 0;

        const targetTokens = cleanSubstantiveOcr(target.ocr_text || '');
        const candTokens = cleanSubstantiveOcr(r.ocr_text || '');
        const textSim =
          targetTokens.length >= 5 && candTokens.length >= 5
            ? Math.max(
                computeTokenJaccard(targetTokens, candTokens),
                computeBigramDice(targetTokens.join(' '), candTokens.join(' '))
              )
            : 0;

        const similarity = Math.min(0.99, embSim * 0.45 + tagJaccard * 0.35 + descSim * 0.20 + catBonus);
        const is_duplicate =
          (target.file_size > 0 && r.file_size === target.file_size && target.original_filename === r.original_filename) ||
          textSim >= 0.82 ||
          (embSim >= 0.92 && tagJaccard >= 0.60 && r.category === target.category) ||
          similarity >= 0.90;

        return {
          screenshot: {
            ...r,
            tags: candTags,
          },
          similarity: Math.round(similarity * 100) / 100,
          shared_tags: shared_tags.slice(0, 4),
          is_duplicate,
        };
      })
      .filter((c) => c.similarity >= 0.32 || c.shared_tags.length >= 2)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 6);

    res.json({ similar: candidates });
  } catch (err: any) {
    console.error('Similar screenshots error:', err);
    res.status(500).json({ error: 'Failed to find similar images' });
  }
});

// Smart Coach & Receipt/Safety Inspector
router.post('/:id/coach', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const userEmail = req.user?.email || userId;
    const { id } = req.params;

    const row = (await db.prepare(`
      SELECT id, original_filename, category, ocr_text, visual_description, tags
      FROM screenshots
      WHERE id = ? AND (user_id = ? OR (user_id IN (SELECT id FROM users WHERE email = ? AND email IS NOT NULL AND email != '')))
    `).get(id, userId, userEmail)) as any;

    if (!row) {
      res.status(404).json({ error: 'Screenshot not found' });
      return;
    }

    const messages = (await db.prepare(`
      SELECT sender_side, sender_label, message_text
      FROM extracted_messages
      WHERE screenshot_id = ?
      ORDER BY sequence_number ASC
    `).all(id)) as any[];

    const gameResult = (await db.prepare('SELECT game_name, kills, rank, damage, map_name FROM game_results WHERE screenshot_id = ?').get(id)) as any;

    const insights = await generateSmartCoachInsights({
      category: row.category || 'other',
      original_filename: row.original_filename || 'image',
      visual_description: row.visual_description || '',
      ocr_text: row.ocr_text || '',
      tags: safeJsonArray(row.tags).map((t: any) => String(t)),
      messages,
      game_result: gameResult || null,
    });

    res.json({
      screenshot_id: row.id,
      ...insights,
    });
  } catch (err: any) {
    console.error('Smart coach error:', err);
    res.status(500).json({ error: 'Failed to generate smart insights', details: err.message });
  }
});

export default router;

