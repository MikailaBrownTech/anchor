// One-tap actions on an alert: the common endings, without typing. Each one records what was done, and
// some also send the person an approved message. The button says so before it is pressed.
import { and, asc, eq, gt, inArray, lte, ne } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { sendText, T } from './messaging';
import { logRide, type RideDetails } from './rides';
import type { Message } from './templates';
import { audit, canManage, claimAlert, getAlert, recordOutcome, UserError, type Staff } from './staff';

type QuickAction = {
  label: string;
  kinds: string[];
  note: string;
  message?: () => Message;
  /** False leaves the alert open, because there is still something to do. */
  closes: boolean;
};

const CONVERSATION = ['help', 'no', 'no_show', 'no_reply', 'unclear', 'call_needed'];

export const QUICK_ACTIONS: Record<string, QuickAction> = {
  bus_pass: { label: 'Bus pass arranged', kinds: ['ride'], note: 'Bus pass arranged.', message: T.ridePass, closes: true },
  ride_arranged: { label: 'Ride arranged', kinds: ['ride'], note: 'Ride arranged.', message: T.rideArranged, closes: true },
  talked: { label: 'We talked', kinds: CONVERSATION, note: 'Called and talked with them.', closes: true },
  no_answer: { label: 'No answer', kinds: [...CONVERSATION, 'ride'], note: 'Called, no answer.', message: T.triedReaching, closes: false },
  came: { label: 'They came', kinds: ['missed'], note: 'Visit recorded as kept.', closes: true },
};

export const actionsFor = (kind: string) =>
  Object.entries(QUICK_ACTIONS).filter(([, a]) => a.kinds.includes(kind)).map(([key, a]) => ({ key, label: a.label, texts: !!a.message }));

const REPEAT_GAP_MS = 4 * 3_600_000; // "we tried to reach you" is not sent again this soon

/** Returns a sentence saying what happened, including whether the person was contacted. */
export async function quickAction(ctx: Ctx, staff: Staff, alertId: number, key: string, details?: RideDetails): Promise<string> {
  const action = Object.hasOwn(QUICK_ACTIONS, key) ? QUICK_ACTIONS[key] : null;
  const row = await getAlert(ctx, staff, alertId);
  if (!row) throw new UserError('Alert not found.');
  if (!action || !action.kinds.includes(row.alert.kind)) throw new UserError('That action does not fit this alert.');
  if (row.alert.status === 'closed') throw new UserError('This alert is already closed.');
  const { alert, person } = row;

  if (key === 'came') {
    const [visit] = await ctx.db.select({ id: s.appointments.id }).from(s.appointments)
      .where(and(eq(s.appointments.personId, person.id), eq(s.appointments.status, 'scheduled'), lte(s.appointments.startsAt, ctx.now())))
      .orderBy(asc(s.appointments.startsAt)).limit(1);
    if (!visit) throw new UserError('No visit is waiting for an outcome. Check the person\'s visits.');
    await recordOutcome(ctx, staff, visit.id, 'kept');
    return action.note;
  }

  // Doing the work makes it yours.
  if (alert.status === 'open') {
    if (!(await claimAlert(ctx, staff, alert.id))) throw new UserError('Someone else just took this alert.');
  } else if (alert.ownerId !== staff.id && !canManage(staff)) {
    throw new UserError('Someone else is working on this alert.');
  }

  // Only the press that actually changes the alert goes on to send anything.
  const [changed] = await ctx.db.update(s.alerts)
    .set(action.closes ? { status: 'closed', action: action.note, closedAt: ctx.now() } : { action: action.note })
    .where(and(eq(s.alerts.id, alert.id), ne(s.alerts.status, 'closed'))).returning({ id: s.alerts.id });
  if (!changed) throw new UserError('This alert is already closed.');
  await audit(ctx, staff, action.closes ? 'alert.close' : 'alert.note', person.id, `alert ${alert.id}: ${key}`);
  // A bus pass or ride is written to the rides log, with any pickup details that were typed in.
  if (key === 'bus_pass' || key === 'ride_arranged') {
    await logRide(ctx, staff, { personId: person.id, kind: key === 'bus_pass' ? 'bus_pass' : 'ride', alertId: alert.id, details });
  }
  if (!action.message) return action.note;

  const message = action.message();
  if (!action.closes) {
    const [recent] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
      eq(s.messages.personId, person.id), inArray(s.messages.kind, ['follow_up']),
      gt(s.messages.at, new Date(ctx.now().getTime() - REPEAT_GAP_MS)))).limit(1);
    if (recent) return `${action.note} They were already messaged recently, so nothing new was sent.`;
  }
  const sent = await sendText(ctx, person, action.closes ? 'notice' : 'follow_up', message);
  const result = sent && sent.status !== 'failed' ? 'A message was sent to them.' : 'No message was sent, so tell them another way.';
  return `${action.note} ${result}`;
}
