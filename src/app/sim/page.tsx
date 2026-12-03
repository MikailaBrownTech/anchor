import { simEnabled } from '@/lib/sim';
import { notFound } from 'next/navigation';
import { and, asc, eq, ne } from 'drizzle-orm';
import { db } from '@/db/client';
import * as s from '@/db/schema';
import { normPhone } from '@/lib/phone';
import { fmtWhen } from '@/lib/time';
import { DeleteEnrollmentButton, SimForm } from './sim-form';

export const dynamic = 'force-dynamic';

const bubble = (out: boolean) => ({
  padding: '8px 12px', borderRadius: 14, margin: '6px 0', maxWidth: '85%', overflowWrap: 'anywhere' as const,
  background: out ? '#dbe7f7' : '#e3e3e8', marginLeft: out ? 0 : 'auto',
});

export default async function Simulator({ searchParams }: { searchParams: Promise<{ phone?: string; to?: string; note?: string }> }) {
  if (!simEnabled()) notFound();
  const q = await searchParams;
  const orgs = await db.select().from(s.orgs).orderBy(asc(s.orgs.id));
  const phone = q.phone ?? '2165550111';
  const to = q.to ?? orgs[0]?.smsNumber ?? '';
  const digits = normPhone(phone);

  const msgs = digits ? await db.select().from(s.messages).where(eq(s.messages.phone, digits)).orderBy(asc(s.messages.id)) : [];
  const [person] = digits ? await db.select().from(s.people).where(eq(s.people.phone, digits)).limit(1) : [];
  const alerts = person
    ? await db.select().from(s.alerts).where(and(eq(s.alerts.personId, person.id), ne(s.alerts.status, 'closed')))
    : [];

  return (
    <>
      <h1>Phone simulator</h1>
      <p style={{ color: '#566873' }}>
        Demo only. Pretend to be a person texting. Numbers ending in 0000 simulate a failed delivery.
        Organization numbers: {orgs.map((o) => o.smsNumber).join(', ')}
      </p>
      <SimForm phone={phone} to={to} />
      <form method="post" action="/sim/reset" style={{ display: 'inline' }}>
        <input type="hidden" name="phone" value={phone} />
        <input type="hidden" name="to" value={to} />
        <button style={{ font: 'inherit', padding: '10px 14px', background: '#fff', color: '#14202b', border: '2px solid #14202b', borderRadius: 8 }}>
          Reset texts
        </button>
      </form>{' '}
      <DeleteEnrollmentButton phone={phone} to={to} />
      <p style={{ color: '#566873', fontSize: '.9rem' }}>
        Reset texts clears only this thread. Enrollment, consent, appointments and alerts stay. Delete enrollment removes everything for this number.
      </p>
      <h2>Skip ahead</h2>
      <form method="post" action="/sim/skip">
        <input type="hidden" name="phone" value={phone} />
        <input type="hidden" name="to" value={to} />
        {[3, 24, 48].map((h) => (
          <button key={h} name="hours" value={h} style={{ font: 'inherit', padding: '10px 14px', marginRight: 8, background: '#fff', color: '#14202b', border: '2px solid #14202b', borderRadius: 8 }}>
            {h === 3 ? '3 hours' : `${h / 24} day${h === 24 ? '' : 's'}`} later
          </button>
        ))}
      </form>
      {q.note && <p><b>{q.note}</b></p>}
      <p style={{ color: '#566873', fontSize: '.9rem' }}>
        Pretends time passed for this person, then runs the background jobs once so reminders, &quot;did you make it&quot;, check-ins and follow-ups can fire. Automatic texts go only 8 AM to 7 PM Cleveland time. It moves this person&apos;s dates, so it cannot be undone.
      </p>
      <h2>Thread</h2>
      <div style={{ background: '#fff', border: '1px solid #d5dee3', borderRadius: 10, padding: 14 }}>
        {msgs.length === 0 && <p style={{ color: '#566873' }}>No texts yet. Try START.</p>}
        {msgs.map((m) => (
          <div key={m.id} style={bubble(m.direction === 'out')}>
            {m.body}
            <div style={{ color: '#566873', fontSize: '.85rem' }}>{m.direction === 'out' ? `Anchor, ${m.status}` : 'You'}</div>
          </div>
        ))}
      </div>
      <h2>What staff would see</h2>
      <div style={{ background: '#fff', border: '1px solid #d5dee3', borderRadius: 10, padding: 14 }}>
        <p>Person status: <b>{person ? person.status : 'not enrolled'}</b></p>
        {alerts.length === 0 ? <p style={{ color: '#566873' }}>No open alerts.</p> : (
          <ul>
            {alerts.map((a) => (
              <li key={a.id}>
                <b>{a.kind}</b>: {a.reason}
                {a.afterHours ? ' (arrived after hours)' : ''}
                {a.dueAt ? ` Due by ${fmtWhen(a.dueAt)}.` : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
