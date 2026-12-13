import { Response } from 'express';
import { db } from '../db';

export type EffectiveTier = 'free' | 'basic' | 'pro';

export interface PlanAccessInfo {
  tier: EffectiveTier;
  isPaid: boolean;
  isBasic: boolean;
  isPro: boolean;
}

/**
 * Resolves a user's live subscription tier, automatically downgrading expired
 * trials or expired paid periods before gating paid endpoints.
 */
export async function getUserPlanAccess(userId: string): Promise<PlanAccessInfo> {
  const row = (await db
    .prepare(
      'SELECT subscription_tier, subscription_status, subscription_expires_at, trial_ends_at FROM users WHERE id = ?'
    )
    .get(userId)) as any;

  let tier: EffectiveTier =
    row?.subscription_tier === 'pro'
      ? 'pro'
      : row?.subscription_tier === 'basic'
      ? 'basic'
      : 'free';

  const now = Date.now();
  if (
    row?.subscription_status === 'trialing' &&
    row?.trial_ends_at &&
    new Date(row.trial_ends_at).getTime() < now
  ) {
    tier = 'free';
    try {
      await db
        .prepare("UPDATE users SET subscription_tier = 'free', subscription_plan = 'free' WHERE id = ?")
        .run(userId);
    } catch {}
  } else if (
    tier !== 'free' &&
    row?.subscription_expires_at &&
    new Date(row.subscription_expires_at).getTime() < now
  ) {
    tier = 'free';
    try {
      await db
        .prepare(
          "UPDATE users SET subscription_tier = 'free', subscription_status = 'expired', subscription_plan = 'free' WHERE id = ?"
        )
        .run(userId);
    } catch {}
  }

  return {
    tier,
    isPaid: tier === 'basic' || tier === 'pro',
    isBasic: tier === 'basic',
    isPro: tier === 'pro',
  };
}

/**
 * Sends a 403 UPGRADE_REQUIRED response when a user attempts to access a Paid feature on Free tier.
 */
export function requirePaidAccess(
  res: Response,
  access: PlanAccessInfo,
  featureName: string
): boolean {
  if (access.isPaid) return true;
  res.status(403).json({
    error: `${featureName} is included in Recall Basic & Pro plans. Upgrade to unlock.`,
    code: 'UPGRADE_REQUIRED',
    required_tier: 'paid',
  });
  return false;
}

