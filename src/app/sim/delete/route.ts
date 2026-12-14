import { simEnabled } from '@/lib/sim';
import { eq, inArray, or } from 'drizzle-orm';
import { db } from '@/db/client';
import * as s from '@/db/schema';
import { normPhone } from '@/lib/phone';
import { getCtx } from '@/server/runtime';
import { unsuppress } from '@/server/suppression';

export const dynamic = 'force-dynamic';

// Demo phone simulator: deletes EVERYTHING for one phone number (person, consent, appointments, alerts, texts)
// so enrollment can be tested from scratch. Disabled in production.
export async function POST(req: Request) {
  if (!simEnabled()) return new Response('Not found', { status: 404 });
  const form = await req.formData();
  const phone = String(form.get('phone') ?? '');
  const to = String(form.get('to') ?? '');
  const digits = normPhone(phone);
  if (digits) {
    await db.transaction(async (tx) => {
      const ids = (await tx.select({ id: s.people.id }).from(s.people).where(eq(s.people.phone, digits))).map((p) => p.id);
      if (ids.length) {
        await tx.delete(s.referrals).where(inArray(s.referrals.personId, ids));
        await tx.delete(s.barriers).where(inArray(s.barriers.personId, ids));
        await tx.delete(s.personNotes).where(inArray(s.personNotes.personId, ids));
        await tx.delete(s.rides).where(inArray(s.rides.personId, ids));
        await tx.delete(s.alerts).where(inArray(s.alerts.personId, ids));
        await tx.delete(s.consents).where(inArray(s.consents.personId, ids));
        await tx.delete(s.appointments).where(inArray(s.appointments.personId, ids));
      }
      // Also their emails and any texts from an earlier number, which would otherwise block the delete.
      await tx.delete(s.messages).where(ids.length ? or(eq(s.messages.phone, digits), inArray(s.messages.personId, ids)) : eq(s.messages.phone, digits));
      if (ids.length) await tx.delete(s.people).where(inArray(s.people.id, ids));
    });
    await unsuppress(getCtx(), digits); // also forget a "wrong number" report, for retesting
  }
  const q = new URLSearchParams({ phone, to });
  return Response.redirect(new URL(`/sim?${q}`, req.url), 303);
}
