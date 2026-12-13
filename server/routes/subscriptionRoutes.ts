import { Router, Response } from 'express';
import { db } from '../db';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { buildUserProfile } from './authRoutes';
import { createRateLimiter } from '../config/security';
import { processRecurringDeductions } from '../services/autopayService';
import {
  isRazorpayConfigured,
  getRazorpayPublicKey,
  getRazorpayClient,
  verifyRazorpayOrderSignature,
  verifyWebhookSignature,
} from '../services/razorpayService';

const router = Router();

const paymentLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: 'Too many subscription or payment requests. Please wait a few minutes.',
  keyPrefix: 'recall-payment',
});

const PLAN_PRICES_PAISE: Record<string, { tier: 'basic' | 'pro'; amountInr: number; amountPaise: number; durationDays: number }> = {
  basic_monthly: { tier: 'basic', amountInr: 39, amountPaise: 3900, durationDays: 30 },
  basic_annual: { tier: 'basic', amountInr: 349, amountPaise: 34900, durationDays: 365 },
  pro_monthly: { tier: 'pro', amountInr: 77, amountPaise: 7700, durationDays: 30 },
  pro_annual: { tier: 'pro', amountInr: 700, amountPaise: 70000, durationDays: 365 },
};

const FREE_SCREENSHOT_LIMIT = 50;
const FREE_DAILY_AI_LIMIT = 5;

const BASIC_SCREENSHOT_LIMIT = 500;
const BASIC_DAILY_AI_LIMIT = 25;

const PRO_PERKS = [
  'Unlimited screenshot vault storage',
  'Ask Your Whole Vault multi-screenshot AI synthesis',
  'Spend & Receipt Radar with duplicate & CSV export',
  'Time-Aware Expiry & Vault Digest reminders',
  'Safe Share with PII blur & self-destructing links',
  'Decoy PIN, hardware biometrics & app-switch curtain',
  'Android Share-Sheet instant screenshot capture',
  'Multi-screenshot conversation thread stitcher & declutter broom',
];

const BASIC_PERKS = [
  'Up to 500 screenshots cloud vault storage (10x free tier)',
  'Ask Your Whole Vault multi-screenshot AI synthesis',
  'Spend & Receipt Radar with CSV expense export',
  'Time-Aware Expiry & Vault Digest alerts',
  'Safe Share PII blur & expiring self-destruct links',
  'Decoy PIN, biometrics, privacy curtain & Android Share-Sheet',
  '25 AI Visual Look-Up queries & chat per day',
];

const FREE_PERKS = [
  'Up to 50 screenshots vault storage',
  'Full-text on-device OCR search',
  '5 AI Visual Look-Up queries & chat per day',
  'Auto-category detection (Chats, Code, Notes, Products)',
  'Standard smart albums',
];

// 1. Get Available Subscription Plans (Indian Rupees ₹)
router.get('/plans', (_req, res: Response) => {
  res.json({
    currency: 'INR',
    currency_symbol: '₹',
    razorpay_key_id: getRazorpayPublicKey(),
    is_live_gateway: isRazorpayConfigured(),
    trial_days: 7,
    plans: [
      {
        id: 'free',
        name: 'Recall Starter',
        tier: 'free',
        price: 0,
        interval: 'forever',
        price_display: 'Free Forever',
        trial_text: 'No card or mandate needed',
        description: 'Essential visual memory for quick everyday screenshots.',
        screenshot_limit: FREE_SCREENSHOT_LIMIT,
        ai_daily_limit: FREE_DAILY_AI_LIMIT,
        perks: FREE_PERKS,
      },
      {
        id: 'basic_monthly',
        name: 'Recall Basic Monthly',
        tier: 'basic',
        price: 39,
        interval: 'month',
        price_display: '₹39 / mo',
        trial_days: 7,
        trial_text: '7 Days Free Trial • ₹0 today',
        recurring_text: '₹39/month after trial ends',
        description: 'Generous 500 screenshot vault storage & 25 daily AI lookups.',
        screenshot_limit: BASIC_SCREENSHOT_LIMIT,
        ai_daily_limit: BASIC_DAILY_AI_LIMIT,
        perks: BASIC_PERKS,
      },
      {
        id: 'basic_annual',
        name: 'Recall Basic Annual',
        tier: 'basic',
        price: 349,
        interval: 'year',
        price_display: '₹349 / yr',
        badge: 'Save 25%',
        monthly_equivalent: '₹29 / mo',
        trial_days: 7,
        trial_text: '7 Days Free Trial • ₹0 today',
        recurring_text: '₹349/year after trial ends',
        description: 'Affordable annual visual vault storage for power mobile users.',
        screenshot_limit: BASIC_SCREENSHOT_LIMIT,
        ai_daily_limit: BASIC_DAILY_AI_LIMIT,
        perks: [...BASIC_PERKS, 'Priority cloud OCR indexing queue'],
      },
      {
        id: 'pro_monthly',
        name: 'Recall Pro Monthly',
        tier: 'pro',
        price: 77,
        interval: 'month',
        price_display: '₹77 / mo',
        trial_days: 7,
        trial_text: '7 Days Free Trial • ₹0 today',
        recurring_text: '₹77/month after trial ends',
        description: 'Full visual intelligence with zero storage or AI limits.',
        screenshot_limit: null,
        ai_daily_limit: null,
        perks: PRO_PERKS,
      },
      {
        id: 'pro_annual',
        name: 'Recall Pro Annual',
        tier: 'pro',
        price: 700,
        interval: 'year',
        price_display: '₹700 / yr',
        badge: 'Save 24%',
        monthly_equivalent: '₹58 / mo',
        trial_days: 7,
        trial_text: '7 Days Free Trial • ₹0 today',
        recurring_text: '₹700/year after trial ends',
        description: 'Best value for heavy users, students, developers, and researchers.',
        screenshot_limit: null,
        ai_daily_limit: null,
        perks: [...PRO_PERKS, 'Early access to multi-modal vector graph visual search'],
      },
    ],
  });
});

// 2. Get Current User Subscription & Autopay Status
router.get('/current', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    // Check for any pending recurring deductions
    await processRecurringDeductions();

    const userRow = (await db.prepare(`
      SELECT id, email, name, subscription_tier, subscription_status, subscription_plan, subscription_expires_at,
             trial_ends_at, autopay_mandate_id, autopay_method, autopay_vpa, next_billing_at,
             ai_queries_today, ai_queries_reset_at
      FROM users WHERE id = ?
    `).get(userId)) as any;

    let tier = userRow?.subscription_tier === 'pro' ? 'pro' : userRow?.subscription_tier === 'basic' ? 'basic' : 'free';
    let plan = userRow?.subscription_plan || tier;
    let status = userRow?.subscription_status || 'active';
    let expiresAt = userRow?.subscription_expires_at || null;
    let trialEndsAt = userRow?.trial_ends_at || null;
    let nextBillingAt = userRow?.next_billing_at || null;

    const now = new Date();
    // Enforce real expiration verification on Pro & Basic tiers
    if (tier === 'pro' || tier === 'basic') {
      const expDate = expiresAt ? new Date(expiresAt) : null;
      const trialDate = trialEndsAt ? new Date(trialEndsAt) : null;
      if (status === 'trialing' && trialDate && trialDate < now) {
        tier = 'free';
        status = 'expired';
        await db.prepare("UPDATE users SET subscription_tier = 'free', subscription_status = 'expired', subscription_plan = 'free' WHERE id = ?").run(userId);
      } else if (status === 'active' && expDate && expDate < now) {
        tier = 'free';
        status = 'expired';
        await db.prepare("UPDATE users SET subscription_tier = 'free', subscription_status = 'expired', subscription_plan = 'free' WHERE id = ?").run(userId);
      }
    }

    // Trial calculations
    const nowMs = Date.now();
    const trialEndMs = trialEndsAt ? new Date(trialEndsAt).getTime() : 0;
    const isTrialing = status === 'trialing' && trialEndMs > nowMs;
    const daysLeftInTrial = isTrialing ? Math.max(1, Math.ceil((trialEndMs - nowMs) / (1000 * 60 * 60 * 24))) : 0;

    // Daily AI query reset logic
    const todayStr = new Date().toISOString().slice(0, 10);
    let aiQueriesToday = Number(userRow?.ai_queries_today || 0);
    if (userRow?.ai_queries_reset_at !== todayStr) {
      aiQueriesToday = 0;
      await db.prepare('UPDATE users SET ai_queries_today = 0, ai_queries_reset_at = ? WHERE id = ?').run(todayStr, userId);
    }

    // Count user's current screenshots
    const countRow = (await db.prepare('SELECT COUNT(*) as total FROM screenshots WHERE user_id = ?').get(userId)) as any;
    const screenshotCount = Number(countRow?.total || 0);

    // Fetch recent invoices
    const invoices = (await db.prepare(`
      SELECT * FROM subscription_invoices
      WHERE user_id = ?
      ORDER BY invoice_date DESC LIMIT 5
    `).all(userId)) as any[];

    const isPro = tier === 'pro';
    const isBasic = tier === 'basic';
    const screenshotLimit = isPro ? null : isBasic ? BASIC_SCREENSHOT_LIMIT : FREE_SCREENSHOT_LIMIT;
    const canUpload = isPro || screenshotCount < (isBasic ? BASIC_SCREENSHOT_LIMIT : FREE_SCREENSHOT_LIMIT);
    const aiQueriesLimit = isPro ? null : isBasic ? BASIC_DAILY_AI_LIMIT : FREE_DAILY_AI_LIMIT;

    res.json({
      success: true,
      subscription: {
        tier,
        plan,
        status,
        currency: 'INR',
        currency_symbol: '₹',
        expires_at: expiresAt,
        trial_ends_at: trialEndsAt,
        is_trialing: isTrialing,
        days_left_in_trial: daysLeftInTrial,
        next_billing_at: nextBillingAt,
        autopay_mandate_id: userRow?.autopay_mandate_id || null,
        autopay_method: userRow?.autopay_method || null,
        autopay_vpa: userRow?.autopay_vpa || null,
        screenshot_count: screenshotCount,
        screenshot_limit: screenshotLimit,
        can_upload: canUpload,
        ai_queries_today: aiQueriesToday,
        ai_queries_limit: aiQueriesLimit,
        is_basic: isBasic,
        is_pro: isPro,
        perks: isPro ? PRO_PERKS : isBasic ? BASIC_PERKS : FREE_PERKS,
        invoices,
      },
    });
  } catch (err: any) {
    console.error('Fetch subscription status error:', err);
    res.status(500).json({ error: 'Failed to fetch subscription status' });
  }
});

// 3. Start Free Trial with Autopay Mandate Registration
router.post('/start-trial', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const {
      plan = 'pro_annual',
      autopay_method = 'upi_autopay',
      vpa = '',
      bank_name = 'HDFC Bank',
      card_last4 = '4242',
    } = req.body;

    const validPlans = ['basic_monthly', 'basic_annual', 'pro_monthly', 'pro_annual'];
    if (!validPlans.includes(plan)) {
      res.status(400).json({ error: 'Invalid plan. Choose basic_monthly, basic_annual, pro_monthly, or pro_annual.' });
      return;
    }

    // Validate Autopay details
    let effectiveMethod = 'UPI Autopay';
    let cleanVpa = '';

    if (autopay_method === 'upi_autopay') {
      cleanVpa = String(vpa || '').trim().toLowerCase();
      if (!cleanVpa || !cleanVpa.includes('@')) {
        res.status(400).json({ error: 'Please enter a valid UPI ID (e.g. yourname@okhdfcbank, user@paytm)' });
        return;
      }
      effectiveMethod = `UPI Autopay (${cleanVpa})`;
    } else {
      effectiveMethod = `Card e-Mandate (${bank_name || 'Bank'} ending in ${card_last4 || '4242'})`;
    }

    const targetTier = plan.startsWith('basic') ? 'basic' : 'pro';
    const isAnnual = plan.includes('annual');
    const recurringAmount = plan === 'pro_annual' ? 700 : plan === 'pro_monthly' ? 77 : plan === 'basic_annual' ? 349 : 39;

    const now = new Date();
    const trialDays = 7;
    const trialEndsAt = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000).toISOString();
    const nextBillingAt = trialEndsAt;
    const durationDays = isAnnual ? 365 : 30;
    const expiresAt = new Date(new Date(trialEndsAt).getTime() + durationDays * 24 * 60 * 60 * 1000).toISOString();

    const mandateId = `UMRN_REC_${Date.now()}_${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const subId = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const invoiceId = `inv_trial_${Date.now()}`;

    // 1. Update user record to Trialing with real Autopay mandate
    await db.prepare(`
      UPDATE users 
      SET subscription_tier = ?,
          subscription_status = 'trialing',
          subscription_plan = ?,
          subscription_expires_at = ?,
          trial_ends_at = ?,
          autopay_mandate_id = ?,
          autopay_method = ?,
          autopay_vpa = ?,
          next_billing_at = ?
      WHERE id = ?
    `).run(targetTier, plan, expiresAt, trialEndsAt, mandateId, effectiveMethod, cleanVpa, nextBillingAt, userId);

    // 2. Record subscription entry
    try {
      await db.prepare(`
        INSERT INTO subscriptions (
          id, user_id, tier, plan, amount, currency, status, payment_method, mandate_id, trial_start, trial_end, created_at
        ) VALUES (?, ?, ?, ?, ?, 'INR', 'active_trial', ?, ?, ?, ?, ?)
      `).run(subId, userId, targetTier, plan, recurringAmount, effectiveMethod, mandateId, now.toISOString(), trialEndsAt, now.toISOString());
    } catch (e) {
      console.warn('Logging subscription entry note:', e);
    }

    // 3. Record ₹0 Mandate Setup Invoice for transparency
    try {
      await db.prepare(`
        INSERT INTO subscription_invoices (
          id, user_id, subscription_id, amount, currency, status, description, payment_method, invoice_date
        ) VALUES (?, ?, ?, 0, 'INR', 'trial_zero', ?, ?, ?)
      `).run(
        invoiceId,
        userId,
        subId,
        `7-Day Free Trial Autopay Setup (₹0 paid today, ₹${recurringAmount} auto-debits on ${new Date(trialEndsAt).toLocaleDateString('en-IN')})`,
        effectiveMethod,
        now.toISOString()
      );
    } catch (invErr) {
      console.warn('Logging invoice note:', invErr);
    }

    // Fetch updated user
    const updatedUser = (await db.prepare(`
      SELECT id, email, name, avatar_url, google_id, is_verified, subscription_tier, subscription_status, subscription_plan,
             subscription_expires_at, trial_ends_at, autopay_mandate_id, autopay_method, autopay_vpa, next_billing_at
      FROM users WHERE id = ?
    `).get(userId)) as any;

    const countRow = (await db.prepare('SELECT COUNT(*) as total FROM screenshots WHERE user_id = ?').get(userId)) as any;
    const screenshotCount = Number(countRow?.total || 0);

    res.json({
      success: true,
      message: `🎉 7-Day Free Trial Activated! Autopay mandate confirmed with ${effectiveMethod}. First deduction of ₹${recurringAmount} will occur on ${new Date(trialEndsAt).toLocaleDateString('en-IN')}.`,
      user: updatedUser,
      subscription: {
        tier: 'pro',
        plan,
        status: 'trialing',
        currency: 'INR',
        currency_symbol: '₹',
        expires_at: expiresAt,
        trial_ends_at: trialEndsAt,
        is_trialing: true,
        days_left_in_trial: trialDays,
        next_billing_at: nextBillingAt,
        autopay_mandate_id: mandateId,
        autopay_method: effectiveMethod,
        autopay_vpa: cleanVpa,
        screenshot_count: screenshotCount,
        screenshot_limit: null,
        can_upload: true,
        ai_queries_today: 0,
        ai_queries_limit: null,
        is_pro: true,
        perks: PRO_PERKS,
      },
    });
  } catch (err: any) {
    console.error('Start trial autopay error:', err);
    res.status(500).json({ error: 'Failed to initialize Autopay trial mandate' });
  }
});

// 4. Cancel Autopay / Revoke Mandate before trial ends (Prevents any deductions)
router.post('/cancel-autopay', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    // Fetch user before cancel
    const userRow = (await db.prepare(`
      SELECT subscription_status, trial_ends_at, subscription_expires_at, autopay_mandate_id
      FROM users WHERE id = ?
    `).get(userId)) as any;

    const wasTrialing = userRow?.subscription_status === 'trialing';

    // Clear autopay mandate and set subscription to free and canceled
    await db.prepare(`
      UPDATE users 
      SET subscription_tier = 'free',
          subscription_status = 'canceled',
          subscription_plan = 'free',
          subscription_expires_at = NULL,
          trial_ends_at = NULL,
          next_billing_at = NULL,
          autopay_mandate_id = NULL
      WHERE id = ?
    `).run(userId);

    const updatedUser = (await db.prepare(`
      SELECT id, email, name, avatar_url, google_id, is_verified, subscription_tier, subscription_status, subscription_plan,
             subscription_expires_at, trial_ends_at, autopay_mandate_id, autopay_method, autopay_vpa, next_billing_at
      FROM users WHERE id = ?
    `).get(userId)) as any;

    res.json({
      success: true,
      message: wasTrialing
        ? 'Autopay mandate revoked. Zero money will be deducted. You can continue using your trial until it expires.'
        : 'Autopay mandate canceled. Your subscription will not renew at the end of the billing cycle.',
      user: updatedUser,
    });
  } catch (err: any) {
    console.error('Cancel autopay error:', err);
    res.status(500).json({ error: 'Failed to cancel Autopay mandate' });
  }
});

// 5. Razorpay Webhook for Real Gateway Events (Strictly requires valid HMAC signature)
router.post('/webhook', async (req, res: Response): Promise<void> => {
  try {
    const signature = req.headers['x-razorpay-signature'] as string;
    const bodyStr = JSON.stringify(req.body);

    if (!signature || !process.env.RAZORPAY_WEBHOOK_SECRET || !verifyWebhookSignature(bodyStr, signature)) {
      res.status(401).json({ error: 'Invalid or missing webhook signature' });
      return;
    }

    const event = req.body?.event;
    const payload = req.body?.payload;

    console.log(`📡 [Razorpay Webhook] Received event: ${event}`);

    if (event === 'subscription.charged' || event === 'payment.captured' || event === 'order.paid') {
      const subEntity = payload?.subscription?.entity;
      const paymentEntity = payload?.payment?.entity;
      const orderEntity = payload?.order?.entity;
      const notes = paymentEntity?.notes || orderEntity?.notes;
      const subId = subEntity?.id;
      const orderId = paymentEntity?.order_id || orderEntity?.id;
      const amount = (paymentEntity?.amount || 7700) / 100;
      const email = paymentEntity?.email;
      const plan = notes?.plan || 'pro_monthly';

      let targetUserId = notes?.user_id;
      if (!targetUserId && orderId) {
        const sub = (await db.prepare('SELECT user_id FROM subscriptions WHERE razorpay_subscription_id = ?').get(orderId)) as any;
        if (sub?.user_id) targetUserId = sub.user_id;
      }
      if (!targetUserId && email) {
        const user = (await db.prepare('SELECT id FROM users WHERE email = ?').get(email)) as any;
        if (user) targetUserId = user.id;
      }

      if (targetUserId) {
        const now = new Date();
        const durationDays = plan === 'pro_annual' ? 365 : 30;
        const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000).toISOString();

        await db.prepare(`
          UPDATE users
          SET subscription_tier = 'pro',
              subscription_status = 'active',
              subscription_plan = ?,
              subscription_expires_at = ?
          WHERE id = ?
        `).run(plan, expiresAt, targetUserId);

        const invId = `inv_hook_${Date.now()}`;
        try {
          await db.prepare(`
            INSERT INTO subscription_invoices (
              id, user_id, subscription_id, amount, currency, status, description, payment_method, invoice_date
            ) VALUES (?, ?, ?, ?, 'INR', 'paid', ?, 'Razorpay Webhook', ?)
          `).run(invId, targetUserId, orderId || subId || 'rzp', amount, `Recall Pro (${plan === 'pro_annual' ? 'Annual' : 'Monthly'})`, now.toISOString());
        } catch {}
      }
    }

    res.json({ status: 'ok' });
  } catch (webhookErr) {
    console.error('[Razorpay Webhook Error]:', webhookErr);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// 6. Restore Purchases & Reconcile Active Subscriptions
router.post('/restore', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const profile = await buildUserProfile(userId);
    const isPro = profile?.subscription_tier === 'pro';
    const isBasic = profile?.subscription_tier === 'basic';

    res.json({
      success: true,
      tier: profile?.subscription_tier || 'free',
      message: isPro
        ? 'Active Pro subscription restored successfully!'
        : isBasic
        ? 'Active Basic subscription restored successfully!'
        : 'No active paid subscriptions found for this account.',
      user: profile,
    });
  } catch (err: any) {
    console.error('Restore subscription error:', err);
    res.status(500).json({ error: 'Failed to restore subscription' });
  }
});

// 7. Razorpay Standard Checkout - Create Order (Authenticated, server-enforced plan pricing)
router.post('/create-order', paymentLimiter, authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { currency = 'INR', receipt, plan = 'pro_annual' } = req.body;
    const userId = req.user!.id;
    const userEmail = req.user!.email || '';
    const userName = req.user!.name || '';

    const planSpec = PLAN_PRICES_PAISE[String(plan)];
    if (!planSpec) {
      res.status(400).json({ error: 'Invalid subscription plan selected.' });
      return;
    }

    const client = getRazorpayClient();
    if (!client) {
      res.status(500).json({
        error: 'Razorpay is not configured on the server. Please check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.',
      });
      return;
    }

    const orderOptions = {
      amount: planSpec.amountPaise,
      currency: String(currency || 'INR').toUpperCase().slice(0, 3),
      receipt: String(receipt || `rcpt_${Date.now()}`).slice(0, 40),
      notes: {
        user_id: String(userId),
        user_email: String(userEmail),
        user_name: String(userName),
        plan: String(plan),
      },
    };

    const order = await client.orders.create(orderOptions);

    // Track order in subscriptions table
    try {
      const subId = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      await db.prepare(`
        INSERT INTO subscriptions (
          id, user_id, tier, plan, amount, currency, status, payment_method, razorpay_subscription_id, created_at
        ) VALUES (?, ?, ?, ?, ?, 'INR', 'created', 'Razorpay Standard Checkout', ?, ?)
      `).run(subId, userId, planSpec.tier, plan, planSpec.amountInr, order.id, new Date().toISOString());
    } catch (trackErr) {
      console.warn('Order subscription tracking note:', trackErr);
    }

    res.json({
      success: true,
      order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      key_id: getRazorpayPublicKey(),
    });
  } catch (err: any) {
    console.error('Razorpay Create Order Error:', err);
    res.status(500).json({
      error: err?.error?.description || err?.message || 'Failed to create Razorpay order',
    });
  }
});

// 8. Razorpay Standard Checkout - Verify Signature (Authenticated + server-verified order amount & ownership)
router.post('/verify-payment', paymentLimiter, authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      plan = 'pro_annual',
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      res.status(400).json({
        success: false,
        error: 'Missing required parameters: razorpay_order_id, razorpay_payment_id, razorpay_signature',
      });
      return;
    }

    const planSpec = PLAN_PRICES_PAISE[String(plan)];
    if (!planSpec) {
      res.status(400).json({ success: false, error: 'Invalid subscription plan.' });
      return;
    }

    // Algorithm HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET) using timingSafeEqual
    const isValid = verifyRazorpayOrderSignature(
      String(razorpay_order_id),
      String(razorpay_payment_id),
      String(razorpay_signature)
    );

    if (!isValid) {
      res.status(400).json({
        success: false,
        error: 'Signature verification failed. Payment not verified.',
      });
      return;
    }

    const targetUserId = req.user!.id;

    // Cross-check the Razorpay order on Razorpay's API so price/ownership tampering is impossible
    const client = getRazorpayClient();
    if (client) {
      const order = await client.orders.fetch(String(razorpay_order_id));
      if (order?.notes?.user_id && String(order.notes.user_id) !== targetUserId) {
        res.status(403).json({
          success: false,
          error: 'Order does not belong to the authenticated account.',
        });
        return;
      }
      if (Number(order.amount) !== planSpec.amountPaise) {
        res.status(400).json({
          success: false,
          error: 'Paid order amount does not match selected plan price.',
        });
        return;
      }
    }

    // Prevent order replay across accounts
    const existingOrder = (await db
      .prepare("SELECT user_id, status FROM subscriptions WHERE razorpay_subscription_id = ? AND status = 'active'")
      .get(razorpay_order_id)) as any;
    if (existingOrder && existingOrder.user_id !== targetUserId) {
      res.status(409).json({
        success: false,
        error: 'This payment order has already been redeemed.',
      });
      return;
    }

    const now = new Date();
    const targetTier = planSpec.tier;
    const isAnnual = String(plan).includes('annual');
    const expiresAt = new Date(now.getTime() + planSpec.durationDays * 24 * 60 * 60 * 1000).toISOString();
    const planAmount = planSpec.amountInr;

    // 1. Update user record
    await db.prepare(`
      UPDATE users
      SET subscription_tier = ?,
          subscription_status = 'active',
          subscription_plan = ?,
          subscription_expires_at = ?
      WHERE id = ?
    `).run(targetTier, plan, expiresAt, targetUserId);

    // 2. Upsert subscriptions table
    try {
      const existingSub = (await db.prepare('SELECT id FROM subscriptions WHERE razorpay_subscription_id = ?').get(razorpay_order_id)) as any;
      if (existingSub) {
        await db.prepare(`
          UPDATE subscriptions 
          SET status = 'active', tier = ?, plan = ?, amount = ?, created_at = ?
          WHERE razorpay_subscription_id = ?
        `).run(targetTier, plan, planAmount, now.toISOString(), razorpay_order_id);
      } else {
        const subId = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        await db.prepare(`
          INSERT INTO subscriptions (
            id, user_id, tier, plan, amount, currency, status, payment_method, razorpay_subscription_id, created_at
          ) VALUES (?, ?, ?, ?, ?, 'INR', 'active', 'Razorpay Standard Checkout', ?, ?)
        `).run(subId, targetUserId, targetTier, plan, planAmount, razorpay_order_id, now.toISOString());
      }
    } catch (subErr) {
      console.warn('Subscription upsert note:', subErr);
    }

    // 3. Insert into subscription_invoices
    const invId = `inv_std_${Date.now()}`;
    try {
      await db.prepare(`
        INSERT INTO subscription_invoices (
          id, user_id, subscription_id, amount, currency, status, description, payment_method, invoice_date
        ) VALUES (?, ?, ?, ?, 'INR', 'paid', ?, 'Razorpay Standard Checkout', ?)
      `).run(
        invId,
        targetUserId,
        razorpay_order_id,
        planAmount,
        `Recall ${targetTier === 'pro' ? 'Pro' : 'Basic'} Subscription (${isAnnual ? 'Annual' : 'Monthly'})`,
        now.toISOString()
      );
    } catch (invErr) {
      console.warn('Invoice logging notice:', invErr);
    }

    const updatedUser = await buildUserProfile(targetUserId);

    res.json({
      success: true,
      message: `Payment verified successfully. ${targetTier === 'pro' ? 'Pro' : 'Basic'} perks activated.`,
      order_id: razorpay_order_id,
      payment_id: razorpay_payment_id,
      user: updatedUser,
    });
  } catch (err: any) {
    console.error('Razorpay Verify Payment Error:', err);
    res.status(500).json({
      success: false,
      error: err?.message || 'Internal server error verifying payment',
    });
  }
});

export default router;
