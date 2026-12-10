// What a person can do from their email link. Nothing happens just by opening the link, because some mail
// filters open every link: each action is a button the person presses.
import { and, eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { fmtWhen, whenWithin } from '@/lib/time';
import { PHONE_PLACE } from './booking';
import type { Ctx } from './ctx';
import { readEmailToken } from './email';
import {
  activate, answerAttendance, attendanceVisit, autoClose, checkInReason, createAlert, nextAppointment, requestRide, sendText, staffLine, T, withdraw,
} from './messaging';
import { planUrl } from './plan-token';

export const EMAIL_ACTIONS = ['join', 'confirm', 'ride', 'help', 'yes', 'no', 'good', 'hard', 'urgent', 'stop', 'wrong'] as const;
export type EmailAction = (typeof EMAIL_ACTIONS)[number];

const PRESSED: Record<EmailAction, string> = {
  join: 'Pressed: Join', confirm: 'Pressed: I will be there', ride: 'Pressed: I need a ride', help: 'Pressed: I need help',
  yes: 'Pressed: Yes, I made it', no: 'Pressed: No, I did not make it',
  good: 'Pressed: Things are OK', hard: 'Pressed: Things are hard', urgent: 'Pressed: I need help now', stop: 'Pressed: Stop emails', wrong: 'Pressed: Not for me',
};

/** A check-in can be answered for a week. */
const checkInOpen = (ctx: Ctx, sent: Date | null) => !!sent && ctx.now().getTime() - sent.getTime() <= 7 * 86_400_000;

export async function emailPage(ctx: Ctx, token: string) {
  const person = await readEmailToken(ctx, token);
  if (!person) return null;
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, person.orgId));
  const joined = person.status !== 'pending' && person.status !== 'stopped' && person.status !== 'closed';
  const next = joined ? await nextAppointment(ctx, person.id) : null;
  const asking = joined && person.chatState === 'awaiting_attendance' ? await attendanceVisit(ctx, person) : null;
  return {
    status: person.status,
    joined,
    canJoin: !joined && !person.deletionRequestedAt && person.status !== 'closed',
    checkingIn: joined && checkInOpen(ctx, person.lastCheckInAt),
    staff: staffLine(org, ctx.now()),
    next: next ? { startsAt: next.startsAt, byPhone: next.place === PHONE_PLACE } : null,
    asking: asking?.status === 'scheduled' ? { startsAt: asking.startsAt } : null,
    planUrl: joined ? planUrl(ctx, person.id) : null,
  };
}

/** Returns false if the link does not work or the button does not apply any more. */
export async function emailAction(ctx: Ctx, token: string, action: EmailAction): Promise<boolean> {
  let person = await readEmailToken(ctx, token);
  if (!person) return false;
  const joined = person.status !== 'pending' && person.status !== 'stopped' && person.status !== 'closed';

  if (action === 'wrong') {
    // Someone else's inbox: forget the address and everything sent to it, and ask staff for the right one.
    await ctx.db.delete(s.messages).where(and(eq(s.messages.personId, person.id), eq(s.messages.channel, 'email')));
    await ctx.db.update(s.people).set({ email: null, chatState: null, chatData: null }).where(eq(s.people.id, person.id));
    await ctx.db.insert(s.auditLog).values({ at: ctx.now(), orgId: person.orgId, personId: person.id, action: 'person.wrong_email_removed' });
    await createAlert(ctx, { ...person, email: null }, 'wrong_number', 'The owner of this email says it is the wrong person. Get the right contact.');
    return true;
  }
  if (person.status === 'closed' && action !== 'stop') return false; // staff closed the case: only STOP still works
  if (action !== 'join' && action !== 'stop' && !joined) return false;
  if (action === 'join' && joined) return true; // pressed twice
  if (action === 'join' && person.deletionRequestedAt) return false; // their data is waiting to be removed
  if (action === 'stop' && person.status === 'stopped') return true;

  await ctx.db.insert(s.messages).values({
    personId: person.id, channel: 'email', email: person.email, direction: 'in', kind: 'reply', body: PRESSED[action], status: 'received', at: ctx.now(),
  });

  if (action === 'stop') {
    await withdraw(ctx, person, 'person by email link');
    return true;
  }
  if (action === 'join') {
    if (person.status === 'stopped') await ctx.db.update(s.people).set({ status: 'pending' }).where(eq(s.people.id, person.id));
    const active = { ...(await activate(ctx, person, 'person by email link')), email: person.email };
    const next = await nextAppointment(ctx, active.id);
    if (next) {
      await sendText(ctx, active, 'appointment', T.appointment(whenWithin(next.startsAt, ctx.now()), ''));
    } else {
      await sendText(ctx, active, 'welcome', T.welcome('', '', false));
      await createAlert(ctx, active, 'new_enrollment', 'Joined by email and has no visit yet. Agree a time and add it.');
    }
    return true;
  }

  // Any button shows the person is reachable again, as a text reply does.
  const [fresh] = await ctx.db.update(s.people)
    .set({ missedReplies: 0, status: 'active' }).where(eq(s.people.id, person.id)).returning();
  person = { ...fresh, email: person.email };
  await autoClose(ctx, person.id, 'no_reply', 'the person replied.');

  switch (action) {
    case 'confirm':
      return true;
    case 'good':
    case 'hard':
    case 'urgent':
      if (!checkInOpen(ctx, person.lastCheckInAt)) return false;
      await ctx.db.update(s.people).set({ lastCheckInAt: null }).where(eq(s.people.id, person.id));
      if (action !== 'good') await createAlert(ctx, person, 'help', checkInReason(action === 'urgent' ? '3' : '2'));
      return true;
    case 'ride':
      await requestRide(ctx, person);
      return true;
    case 'help':
      await createAlert(ctx, person, 'help', 'Person asked for help from an email link.');
      return true;
    case 'yes':
    case 'no': {
      const visit = person.chatState === 'awaiting_attendance' ? await attendanceVisit(ctx, person) : null;
      if (!visit) return false;
      await answerAttendance(ctx, person, visit, action === 'yes');
      return true;
    }
  }
}
