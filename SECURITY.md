# Security Policy

## Supported Versions
Only the latest release on `master`/`main` receives active security patches.

## Core Database & API Protections
- **Parameterized Queries**: Every Turso / LibSQL and SQLite query uses bound parameters (`?`) with strict `user_id` ownership checks.
- **Zero Plaintext Secrets or OTPs**: Passwords are salted with bcrypt (12 rounds) and 6-digit OTPs are stored as SHA-256 digests with constant-time comparison and 5-attempt lockout.
- **Verified Identity**: Google Sign-In strictly validates tokens with Google OAuth endpoints (`userinfo` / `tokeninfo`) and never accepts unsigned JWT claims.
- **Payment Integrity**: Razorpay webhooks require HMAC-SHA256 signature validation (`timingSafeEqual`), and order amounts are computed strictly server-side.

## Reporting a Vulnerability
Please report suspected security vulnerabilities privately to `teamsupport.recall@gmail.com` rather than opening a public issue.

