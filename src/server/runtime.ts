import { db } from '@/db/client';
import { mockEmail } from '@/lib/email/mock';
import { resendProvider } from '@/lib/email/resend';
import { mockProvider } from '@/lib/sms/mock';
import type { Ctx } from './ctx';

/** True when an email service key is set, so emails really go out. */
export const emailIsLive = () => !!process.env.RESEND_API_KEY;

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
    baseUrl: process.env.BASE_URL ?? 'http://localhost:3000',
  };
}
