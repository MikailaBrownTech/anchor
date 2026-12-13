import { db } from '@/db/client';
import { mockEmail } from '@/lib/email/mock';
import { resendProvider } from '@/lib/email/resend';
import { mockProvider } from '@/lib/sms/mock';
import { isDemo } from './common';
import type { Ctx } from './ctx';

/** True when an email service key is set, so emails really go out. */
export const emailIsLive = () => !!process.env.RESEND_API_KEY;

/**
 * The public address that links in texts and emails point to: BASE_URL if set, otherwise the address Vercel
 * gives this site, otherwise localhost (which opens only on the computer running the app).
 */
export function baseUrl(): string {
  const set = process.env.BASE_URL?.trim().replace(/\/+$/, '');
  if (set) return set;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  if (vercel) return `https://${vercel}`;
  return 'http://localhost:3000';
}

/** The context for something a signed-in person did. Nothing the public demo account does sends real email. */
export function ctxFor(staff: { email: string }): Ctx {
  const ctx = getCtx();
  return isDemo(staff) ? { ...ctx, email: mockEmail() } : ctx;
}

/** Production context built from environment settings. */
export function getCtx(): Ctx {
  const secret = process.env.PLAN_SECRET;
  if (!secret) throw new Error('PLAN_SECRET is not set. See .env.example.');
  return {
    db,
    sms: mockProvider(), // swapped for a real vendor adapter later; callers do not change
    email: emailIsLive()
      ? resendProvider(process.env.RESEND_API_KEY!, process.env.EMAIL_FROM || 'Anchor <onboarding@resend.dev>')
      : mockEmail(), // practice mode: emails are recorded but not sent
    now: () => new Date(),
    secret,
    baseUrl: baseUrl(),
  };
}
