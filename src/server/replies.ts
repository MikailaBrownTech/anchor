// Sending one of the approved replies to a person from an alert. Used by the "Send" buttons on AI suggestions, so
// the AI chooses but a person presses the button, and only wording that already exists can go out.
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { contactLine, sendText, T } from './messaging';
import type { Message } from './templates';
import { addNote } from './notes';
import { audit, claimAlert, getAlert, setAlertDue, UserError, type Staff } from './staff';
import { localDateKey } from '@/lib/time';
import { bulletinUrl } from './bulletin';

export const REPLY_KEYS = ['help', 'ride', 'no', 'good', 'thanks', 'tried_reaching', 'confirmed', 'unclear_again'] as const;
export type ReplyKey = (typeof REPLY_KEYS)[number];
export const isReplyKey = (k: string): k is ReplyKey => (REPLY_KEYS as readonly string[]).includes(k);

function messageFor(key: ReplyKey, contact: string, phone: string | null, resourcesLink: string): Message {
  switch (key) {
    case 'help': return T.help(contact, phone, resourcesLink);
    case 'ride': return T.ride(contact);
    case 'no': return T.no(contact, phone);
    case 'good': return T.good();
    case 'thanks': return T.thanks();
    case 'tried_reaching': return T.triedReaching();
    case 'confirmed': return T.confirmed();
    case 'unclear_again': return T.unclearAgain(contact);
  }
}

/** Returns a sentence saying what happened, including whether the person could be messaged. */
export async function sendApprovedReply(ctx: Ctx, staff: Staff, alertId: number, key: string): Promise<string> {
  if (!isReplyKey(key)) throw new UserError('That reply cannot be sent from here.');
  const row = await getAlert(ctx, staff, alertId);
  if (!row) throw new UserError('Alert not found.');
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, row.person.orgId));
  // Doing the work makes it yours, as it does with the one-tap buttons.
  if (row.alert.status === 'open') await claimAlert(ctx, staff, alertId);
  const sent = await sendText(ctx, row.person, 'other', messageFor(key, contactLine(org, ctx.now()), org?.helpPhone ?? null, bulletinUrl(ctx, row.person.orgId)));
  await audit(ctx, staff, 'alert.reply', row.person.id, `alert ${alertId}: ${key}`);
  return sent && sent.status !== 'failed' ? 'The reply was sent.' : 'No message was sent. They may have stopped, paused or chosen calls only, so contact them another way.';
}

/**
 * Does what a suggested next step offers, as its button says. Each is something staff could already do by hand:
 * save a note, send an approved reply, or move the follow-up time. Returns a sentence saying what happened.
 */
export async function applyNextStep(ctx: Ctx, staff: Staff, alertId: number, kind: string, key: string, text: string): Promise<string> {
  const row = await getAlert(ctx, staff, alertId);
  if (!row) throw new UserError('Alert not found.');
  if (kind === 'note') {
    await addNote(ctx, staff, row.person.id, text, 'ai');
    return 'Saved as a note on their record.';
  }
  if (kind === 'text') return sendApprovedReply(ctx, staff, alertId, key);
  if (kind === 'followup') {
    // The next weekday, 10 AM Cleveland time.
    const day = new Date(`${localDateKey(ctx.now())}T12:00:00Z`);
    do day.setUTCDate(day.getUTCDate() + 1); while ([0, 6].includes(day.getUTCDay()));
    await setAlertDue(ctx, staff, alertId, `${day.toISOString().slice(0, 10)}T10:00`);
    return 'Follow-up time moved to the next weekday at 10 AM.';
  }
  throw new UserError('That cannot be done from here.');
}
