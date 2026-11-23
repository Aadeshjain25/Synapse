import type { PrismaService } from '../../core/database/prisma.service';

/**
 * Creator referral links: asksynapse.in/?ref=harshita. The web app keeps the
 * code in a first-party cookie; after sign-up (email or GitHub) the app asks
 * the API to attach it to the new account. Only the code is stored, never
 * anything about the visitor.
 */
export const REF_COOKIE = 'synapse_ref';

/** Only accounts this new can be credited to a creator. */
export const REFERRAL_CLAIM_WINDOW_MS = 48 * 60 * 60 * 1000;

/** Creators earn this share of what their referrals pay. */
export const CREATOR_SHARE = 0.2;

const REF = /^[a-z0-9][a-z0-9_-]{1,39}$/;

/** A clean, lower-cased referral code, or null for anything else. */
export function parseRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const ref = raw.trim().toLowerCase();
  return REF.test(ref) ? ref : null;
}

/**
 * Credit a brand-new account to the creator whose link it came from. First
 * referral wins; accounts older than the claim window can't be credited after
 * the fact. Returns whether it was applied.
 */
export async function claimReferral(
  prisma: Pick<PrismaService, 'user'>,
  userId: string,
  ref: string,
  now = new Date(),
): Promise<boolean> {
  const { count } = await prisma.user.updateMany({
    where: {
      id: userId,
      referredBy: null,
      createdAt: { gte: new Date(now.getTime() - REFERRAL_CLAIM_WINDOW_MS) },
    },
    data: { referredBy: ref, referredAt: now },
  });
  return count > 0;
}
