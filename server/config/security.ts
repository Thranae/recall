import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

const DEV_FALLBACK_JWT_SECRET = crypto.randomBytes(32).toString('hex');

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.trim().length >= 16) {
    return secret.trim();
  }
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    throw new Error('FATAL: JWT_SECRET environment variable must be set (min 16 chars) in production.');
  }
  return secret?.trim() || DEV_FALLBACK_JWT_SECRET;
}

export function hashOtp(otp: string): string {
  return crypto.createHash('sha256').update(String(otp).trim()).digest('hex');
}

export function verifyOtpHash(candidateOtp: string, storedHashOrPlain: string): boolean {
  if (!candidateOtp || !storedHashOrPlain) return false;
  const candidateHash = hashOtp(candidateOtp);
  if (/^[a-f0-9]{64}$/i.test(storedHashOrPlain)) {
    const a = Buffer.from(candidateHash, 'utf8');
    const b = Buffer.from(storedHashOrPlain.toLowerCase(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const a = Buffer.from(String(candidateOtp).trim(), 'utf8');
  const b = Buffer.from(storedHashOrPlain, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function getAllowedOrigins(): string[] {
  return [
    'https://recall-pro.vercel.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost',
    'https://localhost',
    'capacitor://localhost',
    'ionic://localhost',
    process.env.FRONTEND_URL,
  ].filter((o): o is string => Boolean(o && o.trim()));
}

export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // Capacitor native / mobile / curl
  if (process.env.NODE_ENV === 'development') return true;
  const allowed = getAllowedOrigins();
  if (allowed.includes(origin)) return true;
  if (/^https:\/\/recall-pro(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin)) return true;
  return false;
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.removeHeader('X-Powered-By');
  next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  message: string;
  keyPrefix?: string;
}) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const key = `${options.keyPrefix || 'rl'}:${ip}`;
    const now = Date.now();

    if (buckets.size > 5000) {
      for (const [k, v] of buckets.entries()) {
        if (now > v.resetAt) buckets.delete(k);
      }
    }

    const bucket = buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(options.max - 1));
      next();
      return;
    }

    if (bucket.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: options.message });
      return;
    }

    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - bucket.count)));
    next();
  };
}

