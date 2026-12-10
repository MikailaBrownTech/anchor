import { simEnabled } from '@/lib/sim';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import * as s from '@/db/schema';
import { normPhone } from '@/lib/phone';
import { runScheduled } from '@/server/scheduled';
import { getCtx } from '@/server/runtime';

export const dynamic = 'force-dynamic';

const CHOICES = [3, 24, 48]; // hours

// Demo only: pretend time has passed for ONE person. Their dates all move earlier by the same amount, then the
// background jobs run once, so reminders, "did you make it", check-ins and follow-ups fire as they would.
// Texts go out at any hour unless QUIET_HOURS=on, and only for people who can be messaged.
export async function POST(req: Request) {
  if (!simEnabled()) return new Response('Not found', { status: 404 });
  const form = await req.formData();
  const phone = String(form.get('phone') ?? '');
  const to = String(form.get('to') ?? '');
  const hours = Number(form.get('hours'));
  const digits = normPhone(phone);
  const [person] = digits ? await db.select().from(s.people).where(eq(s.people.phone, digits)).limit(1) : [];
  let note = '';
  if (!person || !CHOICES.includes(hours)) note = 'Enroll this number first.';
  else {
    const back = sql.raw(`interval '${hours} hours'`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`update appointments set
        starts_at = starts_at - ${back},
        reminded_day_before_at = reminded_day_before_at - ${back},
        reminded_today_at = reminded_today_at - ${back},
        asked_attendance_at = asked_attendance_at - ${back},
        swept_at = swept_at - ${back},
        followed_up_at = followed_up_at - ${back}
        where person_id = ${person.id}`);
      await tx.execute(sql`update messages set at = at - ${back}, swept_at = swept_at - ${back} where phone = ${digits}`);
      await tx.execute(sql`update alerts set created_at = created_at - ${back}, due_at = due_at - ${back},
        claimed_at = claimed_at - ${back}, closed_at = closed_at - ${back} where person_id = ${person.id}`);
      await tx.execute(sql`update people set created_at = created_at - ${back}, activated_at = activated_at - ${back},
        last_check_in_at = last_check_in_at - ${back} where id = ${person.id}`);
    });
    await runScheduled(getCtx(), { anyHour: true }); // the demo does not wait for staff hours
    note = `Moved ${hours} hours ahead and ran the background jobs.`;
  }
  const q = new URLSearchParams({ phone, to, note });
  return Response.redirect(new URL(`/sim?${q}`, req.url), 303);
}
