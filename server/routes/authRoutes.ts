import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { db } from '../db';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { sendOtpEmail } from '../services/emailService';
import { getJwtSecret, hashOtp, verifyOtpHash, createRateLimiter } from '../config/security';

const router = Router();
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
  keyPrefix: 'recall-auth',
});

const otpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many OTP verification attempts. Please wait 15 minutes.',
  keyPrefix: 'recall-otp',
});

function generateSixDigitOtp(): string {
  return crypto.randomInt(100000, 999999).toString();
}

export async function buildUserProfile(userId: string): Promise<any> {
  const userRow = (await db.prepare(`
    SELECT id, email, name, avatar_url, google_id, is_verified, subscription_tier, subscription_status, subscription_plan,
           subscription_expires_at, trial_ends_at, autopay_mandate_id, autopay_method, autopay_vpa, next_billing_at, ai_queries_today
    FROM users WHERE id = ?
  `).get(userId)) as any;

  if (!userRow) return null;

  let tier = userRow.subscription_tier || 'free';
  let status = userRow.subscription_status || 'active';
  let plan = userRow.subscription_plan || tier;
  let expiresAt = userRow.subscription_expires_at || null;
  const now = new Date();

  // 1. Enforce real expiration verification on tier
  if (tier === 'pro' || tier === 'basic') {
    const expDate = expiresAt ? new Date(expiresAt) : null;
    const trialDate = userRow.trial_ends_at ? new Date(userRow.trial_ends_at) : null;

    if (status === 'canceled' || status === 'expired') {
      tier = 'free';
      await db.prepare("UPDATE users SET subscription_tier = 'free', subscription_plan = 'free' WHERE id = ?").run(userRow.id);
    } else if (status === 'trialing' && trialDate && trialDate < now) {
      tier = 'free';
      status = 'expired';
      await db.prepare("UPDATE users SET subscription_tier = 'free', subscription_status = 'expired', subscription_plan = 'free' WHERE id = ?").run(userRow.id);
    } else if (status === 'active' && expDate && expDate < now) {
      tier = 'free';
      status = 'expired';
      await db.prepare("UPDATE users SET subscription_tier = 'free', subscription_status = 'expired', subscription_plan = 'free' WHERE id = ?").run(userRow.id);
    }
  }

  // 2. Auto-heal: If user is marked free or has no active tier, verify whether they have a paid invoice that is still valid
  if (tier === 'free') {
    try {
      const latestPaidInvoice = (await db.prepare(`
        SELECT * FROM subscription_invoices 
        WHERE user_id = ? AND status = 'paid'
        ORDER BY invoice_date DESC LIMIT 1
      `).get(userRow.id)) as any;

      if (latestPaidInvoice) {
        const invoiceDate = new Date(latestPaidInvoice.invoice_date).getTime();
        const desc = String(latestPaidInvoice.description || '').toLowerCase();
        const isBasicPlan = desc.includes('basic') || Number(latestPaidInvoice.amount) === 39 || Number(latestPaidInvoice.amount) === 349;
        const isAnnual = desc.includes('annual') || Number(latestPaidInvoice.amount) >= 300;
        const validDays = isAnnual ? 365 : 30;
        const expiryTime = invoiceDate + validDays * 24 * 60 * 60 * 1000;

        if (expiryTime > Date.now()) {
          tier = isBasicPlan ? 'basic' : 'pro';
          status = 'active';
          plan = isBasicPlan ? (isAnnual ? 'basic_annual' : 'basic_monthly') : (isAnnual ? 'pro_annual' : 'pro_monthly');
          expiresAt = new Date(expiryTime).toISOString();
          await db.prepare(`
            UPDATE users 
            SET subscription_tier = ?, subscription_status = 'active', subscription_plan = ?, subscription_expires_at = ?
            WHERE id = ?
          `).run(tier, plan, expiresAt, userRow.id);
        }
      }
    } catch (reconcileErr) {
      console.warn('Auto-reconciliation error:', reconcileErr);
    }
  }

  return {
    id: userRow.id,
    email: userRow.email,
    name: userRow.name,
    avatar_url: userRow.avatar_url,
    google_id: userRow.google_id,
    is_verified: userRow.is_verified,
    subscription_tier: tier,
    subscription_status: status,
    subscription_plan: plan,
    subscription_expires_at: expiresAt,
    trial_ends_at: userRow.trial_ends_at || null,
    autopay_mandate_id: userRow.autopay_mandate_id || null,
    autopay_method: userRow.autopay_method || null,
    autopay_vpa: userRow.autopay_vpa || null,
    next_billing_at: userRow.next_billing_at || null,
    ai_queries_today: userRow.ai_queries_today || 0,
  };
}

// 1. Signup / Registration with 6-Digit OTP Email Verification (Packwise Standard)
router.post('/signup', authLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password, name } = req.body;

    if (!email || !password || !name) {
      res.status(400).json({ error: 'Email, password, and name are required' });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    if (!EMAIL_RE.test(normalizedEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address' });
      return;
    }
    if (String(password).length < 6 || String(password).length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters' });
      return;
    }

    const checkUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const existing = (await checkUser.get(normalizedEmail)) as any;

    if (existing && existing.is_verified === 1) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    const salt = await bcrypt.genSalt(12);
    const password_hash = await bcrypt.hash(String(password), salt);
    const otp = generateSixDigitOtp();
    const otpHash = hashOtp(otp);
    const otpExpires = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    let userId: string;
    if (existing) {
      userId = existing.id;
      const updateUser = db.prepare(`
        UPDATE users 
        SET name = ?, password_hash = ?, otp_code = ?, otp_expires = ?, otp_attempts = 0, otp_locked_until = NULL
        WHERE id = ? AND is_verified = 0
      `);
      await updateUser.run(String(name).trim(), password_hash, otpHash, otpExpires, userId);
    } else {
      userId = `user_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const created_at = new Date().toISOString();
      const insertUser = db.prepare(`
        INSERT INTO users (id, email, password_hash, name, is_verified, otp_code, otp_expires, otp_attempts, created_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?)
      `);
      await insertUser.run(userId, normalizedEmail, password_hash, String(name).trim(), otpHash, otpExpires, created_at);
    }

    // Send real verification email and await before responding (critical for serverless execution)
    let emailSent = false;
    try {
      emailSent = await sendOtpEmail(normalizedEmail, otp, 'signup');
    } catch (err) {
      console.error('[Auth Signup] Email delivery failed:', err);
    }

    res.status(200).json({
      success: true,
      message: emailSent
        ? 'Verification code sent to your email.'
        : 'Verification code generated. Please check your inbox.',
      email: normalizedEmail,
      email_sent: emailSent,
    });
  } catch (err: any) {
    console.error('Signup error:', err);
    res.status(500).json({ error: 'Failed to process signup' });
  }
});

// Legacy /register alias (strictly enforces email OTP verification; no unverified bypass)
router.post('/register', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const { email, password, name } = req.body;
  if (!email || !password || !name) {
    res.status(400).json({ error: 'Email, password, and name are required' });
    return;
  }
  const normalizedEmail = String(email).toLowerCase().trim();
  if (!EMAIL_RE.test(normalizedEmail) || String(password).length < 6) {
    res.status(400).json({ error: 'Valid email and password (min 6 chars) are required' });
    return;
  }

  try {
    const existing = (await db.prepare('SELECT id, is_verified FROM users WHERE email = ?').get(normalizedEmail)) as any;
    if (existing && existing.is_verified === 1) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    const salt = await bcrypt.genSalt(12);
    const password_hash = await bcrypt.hash(String(password), salt);
    const otp = generateSixDigitOtp();
    const otpHash = hashOtp(otp);
    const otpExpires = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    if (existing) {
      await db.prepare(`
        UPDATE users
        SET name = ?, password_hash = ?, otp_code = ?, otp_expires = ?, otp_attempts = 0, otp_locked_until = NULL
        WHERE id = ? AND is_verified = 0
      `).run(String(name).trim(), password_hash, otpHash, otpExpires, existing.id);
    } else {
      const id = `user_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      await db.prepare(`
        INSERT INTO users (id, email, password_hash, name, is_verified, otp_code, otp_expires, otp_attempts, created_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?)
      `).run(id, normalizedEmail, password_hash, String(name).trim(), otpHash, otpExpires, new Date().toISOString());
    }

    let emailSent = false;
    try {
      emailSent = await sendOtpEmail(normalizedEmail, otp, 'signup');
    } catch (err) {
      console.error('[Auth Register] Email delivery failed:', err);
    }

    res.status(200).json({
      success: true,
      message: 'Verification code sent to your email.',
      email: normalizedEmail,
      email_sent: emailSent,
    });
  } catch (err: any) {
    res.status(400).json({ error: 'Registration failed' });
  }
});

// 2. Verify Signup OTP (Brute-force protected + constant-time SHA-256 verification)
router.post('/verify-signup', otpLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      res.status(400).json({ error: 'Email and 6-digit OTP are required' });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const cleanOtp = String(otp).trim();

    const getUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const user = (await getUser.get(normalizedEmail)) as any;

    if (!user) {
      res.status(404).json({ error: 'Account does not exist. Please sign up first.' });
      return;
    }

    if (user.otp_locked_until && Date.now() < new Date(user.otp_locked_until).getTime()) {
      res.status(429).json({ error: 'Too many failed verification attempts. Please wait 15 minutes or request a new code.' });
      return;
    }

    if (!user.otp_code || !user.otp_expires) {
      res.status(400).json({ error: 'No verification code requested or already verified.' });
      return;
    }

    const expiresTime = new Date(user.otp_expires).getTime();
    if (Date.now() > expiresTime) {
      res.status(400).json({ error: 'Verification code has expired. Please request a new one.' });
      return;
    }

    if (!verifyOtpHash(cleanOtp, user.otp_code)) {
      const nextAttempts = Number(user.otp_attempts || 0) + 1;
      const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      await db.prepare('UPDATE users SET otp_attempts = ?, otp_locked_until = ? WHERE id = ?')
        .run(nextAttempts, lockedUntil, user.id);
      res.status(400).json({ error: 'Invalid verification code. Please check and try again.' });
      return;
    }

    // Mark verified and clear OTP state
    await db.prepare(`
      UPDATE users 
      SET is_verified = 1, otp_code = NULL, otp_expires = NULL, otp_attempts = 0, otp_locked_until = NULL 
      WHERE id = ?
    `).run(user.id);

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, avatar_url: user.avatar_url },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    const userProfile = (await buildUserProfile(user.id)) || {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar_url: user.avatar_url,
      subscription_tier: 'free',
      subscription_status: 'active',
      subscription_plan: 'free',
    };

    res.json({
      success: true,
      message: 'Email verified successfully! Welcome to RECALL.',
      token,
      data: {
        token,
        user: userProfile,
      },
      user: userProfile,
    });
  } catch (err: any) {
    console.error('Verify OTP error:', err);
    res.status(500).json({ error: 'Verification failed' });
  }
});

// 3. Resend OTP
router.post('/resend-otp', authLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { email } = req.body;
    if (!email) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const getUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const user = (await getUser.get(normalizedEmail)) as any;

    if (!user) {
      res.status(404).json({ error: 'Account not found with this email' });
      return;
    }

    const otp = generateSixDigitOtp();
    const otpHash = hashOtp(otp);
    const otpExpires = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await db.prepare('UPDATE users SET otp_code = ?, otp_expires = ?, otp_attempts = 0, otp_locked_until = NULL WHERE id = ?')
      .run(otpHash, otpExpires, user.id);

    let emailSent = false;
    try {
      emailSent = await sendOtpEmail(normalizedEmail, otp, 'signup');
    } catch (err) {
      console.error('[Auth Resend] Email delivery failed:', err);
    }

    res.json({
      success: true,
      message: 'A new 6-digit verification code has been dispatched to your email.',
      email_sent: emailSent,
    });
  } catch (err: any) {
    console.error('Resend OTP error:', err);
    res.status(500).json({ error: 'Failed to resend code' });
  }
});

// 4. Forgot Password / Request Login OTP
router.post('/forgot-password', authLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { email } = req.body;
    if (!email) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const getUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const user = (await getUser.get(normalizedEmail)) as any;

    if (!user) {
      res.status(404).json({ error: 'No account registered with this email address.' });
      return;
    }

    const otp = generateSixDigitOtp();
    const otpHash = hashOtp(otp);
    const otpExpires = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await db.prepare('UPDATE users SET otp_code = ?, otp_expires = ?, otp_attempts = 0, otp_locked_until = NULL WHERE id = ?')
      .run(otpHash, otpExpires, user.id);

    let emailSent = false;
    try {
      emailSent = await sendOtpEmail(normalizedEmail, otp, 'reset');
    } catch (err) {
      console.error('[Auth Forgot] Email delivery failed:', err);
    }

    res.json({
      success: true,
      message: 'Password reset code has been sent to your email.',
      email_sent: emailSent,
    });
  } catch (err: any) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Failed to process password reset request' });
  }
});

// 5. Verify OTP for Passwordless Sign-in / Reset
router.post('/verify-otp', otpLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      res.status(400).json({ error: 'Email and 6-digit OTP code are required' });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const cleanOtp = String(otp).trim();

    const getUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const user = (await getUser.get(normalizedEmail)) as any;

    if (!user) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    if (user.otp_locked_until && Date.now() < new Date(user.otp_locked_until).getTime()) {
      res.status(429).json({ error: 'Too many failed verification attempts. Please wait 15 minutes or request a new code.' });
      return;
    }

    if (!user.otp_code || !user.otp_expires) {
      res.status(400).json({ error: 'No pending verification code found for this account' });
      return;
    }

    if (Date.now() > new Date(user.otp_expires).getTime()) {
      res.status(400).json({ error: 'Verification code has expired. Please request a new one.' });
      return;
    }

    if (!verifyOtpHash(cleanOtp, user.otp_code)) {
      const nextAttempts = Number(user.otp_attempts || 0) + 1;
      const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      await db.prepare('UPDATE users SET otp_attempts = ?, otp_locked_until = ? WHERE id = ?')
        .run(nextAttempts, lockedUntil, user.id);
      res.status(400).json({ error: 'Invalid verification code. Please check and try again.' });
      return;
    }

    // Verified: clear OTP and set is_verified to 1
    await db.prepare('UPDATE users SET is_verified = 1, otp_code = NULL, otp_expires = NULL, otp_attempts = 0, otp_locked_until = NULL WHERE id = ?')
      .run(user.id);

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, avatar_url: user.avatar_url },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    const userProfile = (await buildUserProfile(user.id)) || {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar_url: user.avatar_url,
      subscription_tier: 'free',
      subscription_status: 'active',
      subscription_plan: 'free',
    };

    res.json({
      success: true,
      message: 'Identity verified successfully',
      token,
      data: {
        token,
        user: userProfile,
      },
      user: userProfile,
    });
  } catch (err: any) {
    console.error('Verify OTP error:', err);
    res.status(500).json({ error: 'Failed to verify code' });
  }
});

// 6. Login User
router.post('/login', authLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const getUser = db.prepare('SELECT * FROM users WHERE email = ?');
    const user = (await getUser.get(normalizedEmail)) as any;

    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    if (user.google_id && (!user.password_hash || user.password_hash === '')) {
      res.status(401).json({
        error: "This account was registered with Google. Please use 'Continue with Google', or tap 'Forgot password?' to log in with a 6-digit email code.",
      });
      return;
    }

    const isMatch = await bcrypt.compare(String(password), user.password_hash || '');
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    // If account was created via signup but not verified yet, send a fresh hashed OTP
    if (user.is_verified === 0) {
      const otp = generateSixDigitOtp();
      const otpHash = hashOtp(otp);
      const otpExpires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      await db.prepare('UPDATE users SET otp_code = ?, otp_expires = ?, otp_attempts = 0, otp_locked_until = NULL WHERE id = ?')
        .run(otpHash, otpExpires, user.id);
      let emailSent = false;
      try {
        emailSent = await sendOtpEmail(normalizedEmail, otp, 'signup');
      } catch (err) {
        console.error('[Auth Login] Email delivery failed:', err);
      }

      res.status(403).json({
        error: 'Email not verified yet. We just sent a fresh 6-digit code to your inbox.',
        requires_verification: true,
        email: normalizedEmail,
        email_sent: emailSent,
      });
      return;
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, avatar_url: user.avatar_url },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    const userProfile = (await buildUserProfile(user.id)) || {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar_url: user.avatar_url,
      subscription_tier: 'free',
      subscription_status: 'active',
      subscription_plan: 'free',
    };

    res.json({
      success: true,
      message: 'Logged in successfully',
      token,
      data: {
        token,
        user: userProfile,
      },
      user: userProfile,
    });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to authenticate' });
  }
});

// 7. Google Sign-In Route (Cryptographically verified via Google endpoints; raw unverified claims rejected)
router.post('/google', authLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { tokenId, credential } = req.body;

    let userEmail = '';
    let userName = '';
    let userAvatar = '';
    let googleId = '';
    let isVerifiedEmail = false;

    // Option A: Google OAuth Access Token verified with Google userinfo API
    const accessToken = tokenId || (req.headers.authorization?.startsWith('Bearer ya29.') ? req.headers.authorization.slice(7) : null);
    if (accessToken && typeof accessToken === 'string' && accessToken.length > 20) {
      const googleRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (googleRes.ok) {
        const profile: any = await googleRes.json();
        if (profile.email && profile.email_verified !== false) {
          userEmail = String(profile.email).toLowerCase().trim();
          userName = String(profile.name || '').trim();
          userAvatar = String(profile.picture || '');
          googleId = String(profile.sub || '');
          isVerifiedEmail = true;
        }
      }
    }

    // Option B: Google ID Token JWT verified strictly via Google tokeninfo endpoint (never trusting raw unsigned JWT decode)
    if (!isVerifiedEmail && credential && typeof credential === 'string') {
      const tokenInfoRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
      );
      if (tokenInfoRes.ok) {
        const info: any = await tokenInfoRes.json();
        const expectedClientId = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
        const audValid = !expectedClientId || info.aud === expectedClientId;
        const emailVerified = info.email_verified === true || info.email_verified === 'true';
        if (audValid && emailVerified && info.email) {
          userEmail = String(info.email).toLowerCase().trim();
          userName = String(info.name || '').trim();
          userAvatar = String(info.picture || '');
          googleId = String(info.sub || '');
          isVerifiedEmail = true;
        }
      }
    }

    if (!isVerifiedEmail || !userEmail) {
      res.status(401).json({ error: 'Unable to verify Google identity token' });
      return;
    }

    if (!userName) {
      userName = userEmail.split('@')[0];
    }

    const getUser = db.prepare('SELECT * FROM users WHERE email = ? OR (google_id IS NOT NULL AND google_id = ?)');
    let user = (await getUser.get(userEmail, googleId || 'none')) as any;

    if (!user) {
      const id = `user_g_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const created_at = new Date().toISOString();
      await db.prepare(`
        INSERT INTO users (id, email, password_hash, name, avatar_url, google_id, is_verified, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      `).run(id, userEmail, '', userName, userAvatar, googleId, created_at);
      user = { id, email: userEmail, name: userName, avatar_url: userAvatar, google_id: googleId, is_verified: 1 };
    } else {
      await db.prepare(`
        UPDATE users 
        SET avatar_url = COALESCE(?, avatar_url),
            google_id = COALESCE(?, google_id),
            is_verified = 1
        WHERE id = ?
      `).run(userAvatar || user.avatar_url, googleId || user.google_id, user.id);
      if (userAvatar) user.avatar_url = userAvatar;
      if (googleId) user.google_id = googleId;
      user.is_verified = 1;
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, avatar_url: user.avatar_url },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    const userProfile = (await buildUserProfile(user.id)) || {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar_url: user.avatar_url,
      subscription_tier: user.subscription_tier || 'free',
      subscription_status: user.subscription_status || 'active',
      subscription_plan: user.subscription_plan || 'free',
    };

    res.json({
      success: true,
      message: 'Signed in with Google successfully',
      token,
      data: {
        token,
        user: userProfile,
      },
      user: userProfile,
    });
  } catch (err: any) {
    console.error('Google authentication error:', err);
    res.status(500).json({ error: 'Google authentication failed' });
  }
});

// 8. Get Current User Profile
router.get('/me', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const profile = await buildUserProfile(req.user!.id);
    if (profile) {
      res.json({ user: profile });
      return;
    }
    res.json({ user: req.user });
  } catch {
    res.json({ user: req.user });
  }
});

export default router;
