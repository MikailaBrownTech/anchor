import { simEnabled } from '@/lib/sim';
import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import * as s from '@/db/schema';
import { normPhone } from '@/lib/phone';

export const dynamic = 'force-dynamic';

// Demo phone simulator: clears the TEXT THREAD for one phone number and nothing else.
// Enrollment status, consent, appointments, booking progress and alerts are left exactly as they are.
export async function POST(req: Request) {
  if (!simEnabled()) return new Response('Not found', { status: 404 });
  const form = await req.formData();
  const phone = String(form.get('phone') ?? '');
  const to = String(form.get('to') ?? '');
  const digits = normPhone(phone);
  if (digits) await db.delete(s.messages).where(eq(s.messages.phone, digits));
  const q = new URLSearchParams({ phone, to });
  return Response.redirect(new URL(`/sim?${q}`, req.url), 303);
}
