import { simEnabled } from '@/lib/sim';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, asc, eq, ne } from 'drizzle-orm';
import { db } from '@/db/client';
import * as s from '@/db/schema';
import { normPhone } from '@/lib/phone';
import { fmtWhen } from '@/lib/time';
import { DeleteEnrollmentButton } from './sim-form';
import { IPhone, type PhoneMsg } from './sim-phone';

export const dynamic = 'force-dynamic';

// People to pick from in the demo. Each has their own phone number, so each keeps a separate thread.
const PEOPLE = [
  { name: 'Lucas Gates', phone: '2165550142' },
  { name: 'Demo person', phone: '2165550111' },
];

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

  const phoneMsgs: PhoneMsg[] = msgs.map((m) => ({ id: m.id, out: m.direction === 'out', body: m.body, status: m.status, at: new Date(m.at).toISOString() }));

  return (
    <>
      <div className="simtop">
        <h1>Phone simulator</h1>
        <Link className="simbtn dark" href="/caseload">← Back to dashboard</Link>
      </div>
      <p className="lede">
        Demo only. Pretend to be a person texting. Numbers ending in 0000 simulate a failed delivery.
        Organization numbers: {orgs.map((o) => o.smsNumber).join(', ')}
      </p>
      <div className="simgrid">
        <IPhone phone={phone} to={to} name={orgs.find((o) => o.smsNumber === to)?.name ?? 'Anchor'} msgs={phoneMsgs} />
        <div className="simside">
          {q.note && <div className="simnote">{q.note}</div>}
          <form method="get" action="/sim" className="simcard">
            <h2>Who is texting</h2>
            <div className="simrow" style={{ marginBottom: 10 }}>
              {PEOPLE.map((p) => (
                <a key={p.phone} className={`simbtn ${digits === p.phone ? 'dark' : ''}`} style={{ textDecoration: 'none' }} href={`/sim?${new URLSearchParams({ phone: p.phone, to })}`}>{p.name}</a>
              ))}
            </div>
            <label>Your phone<input name="phone" defaultValue={phone} /></label>
            <label>Text to<input name="to" defaultValue={to} /></label>
            <button className="simbtn dark">Switch</button>
          </form>
          <div className="simcard">
            <h2>Skip ahead</h2>
            <form method="post" action="/sim/skip" className="simrow">
              <input type="hidden" name="phone" value={phone} />
              <input type="hidden" name="to" value={to} />
              {[3, 24, 48].map((h) => (
                <button key={h} name="hours" value={h} className="simbtn">
                  {h === 3 ? '3 hours' : `${h / 24} day${h === 24 ? '' : 's'}`} later
                </button>
              ))}
            </form>
            <p className="simhint">
              Pretends time passed for this person, then runs the background jobs once so reminders, &quot;did you make it&quot;, check-ins and follow-ups can fire. Texts go out at any hour here. It moves this person&apos;s dates, so it cannot be undone.
            </p>
          </div>
          <div className="simcard">
            <h2>Start over</h2>
            <div className="simrow">
              <form method="post" action="/sim/reset">
                <input type="hidden" name="phone" value={phone} />
                <input type="hidden" name="to" value={to} />
                <button className="simbtn">Reset texts</button>
              </form>
              <DeleteEnrollmentButton phone={phone} to={to} />
            </div>
            <p className="simhint">Reset texts clears only this thread. Enrollment, consent, appointments and alerts stay. Delete enrollment removes everything for this number.</p>
          </div>
          <div className="simcard">
            <h2>What staff would see</h2>
            <p style={{ margin: '0 0 6px' }}>Person status: <b>{person ? person.status : 'not enrolled'}</b></p>
            {alerts.length === 0 ? <p className="simhint" style={{ margin: 0 }}>No open alerts.</p> : alerts.map((a) => (
              <div key={a.id} className="simalert">
                <b>{a.kind}</b>: {a.reason}
                {a.afterHours ? ' (arrived after hours)' : ''}
                {a.dueAt ? ` Due by ${fmtWhen(a.dueAt)}.` : ''}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
