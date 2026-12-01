import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarClock, CircleCheck, FileText, Inbox, ShieldCheck, TriangleAlert } from 'lucide-react';
import { fmtPhone } from '@/lib/phone';
import { fmtDate, fmtWhen } from '@/lib/time';
import { dueForRemoval, removedCount, RETENTION } from '@/server/retention';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, canManage, getPerson } from '@/server/staff';
import { consents as consentTable } from '@/db/schema';
import { asc, eq } from 'drizzle-orm';
import { removeData } from '../actions';
import { Message, PageHead, Panel, Stat, type Flash } from '../ui';

export const dynamic = 'force-dynamic';

const DAY = 86_400_000;

export default async function PrivacyPage({ searchParams }: { searchParams: Promise<Flash & { id?: string }> }) {
  const staff = await requireStaff();
  if (!canManage(staff)) redirect('/caseload');
  const ctx = getCtx();
  const [due, removed] = await Promise.all([dueForRemoval(ctx, staff.orgId), removedCount(ctx, staff.orgId)]);
  const q = await searchParams;
  // Only someone on the waiting list can be opened here, and the list is already limited to this organization.
  const picked = due.find((d) => d.personId === Number(q.id)) ?? due[0];
  const person = picked ? await getPerson(ctx, staff, picked.personId) : null;
  const history = person
    ? await ctx.db.select().from(consentTable).where(eq(consentTable.personId, person.id)).orderBy(asc(consentTable.id))
    : [];
  await audit(ctx, staff, 'view.privacy', person?.id ?? null);

  const daysLeft = (d: (typeof due)[number]) => Math.ceil((d.removeBy.getTime() - ctx.now().getTime()) / DAY);
  const timeLeft = (d: (typeof due)[number]) => {
    const n = daysLeft(d);
    if (d.why === 'inactive') return 'Ready now';
    return n < 0 ? 'Overdue' : n === 0 ? 'Due today' : `Due in ${n} ${n === 1 ? 'day' : 'days'}`;
  };
  const auto = process.env.RETENTION_AUTO === 'on';

  return (
    <>
      <Message {...q} />
      <PageHead
        icon={ShieldCheck}
        title={`Data removal (${due.length} waiting)`}
        sub={`Personal data is removed within ${RETENTION.requestDays} days of a request, or after ${RETENTION.inactiveMonths} months with no contact. These periods are proposed and need legal approval.`}
      />
      <p className={auto ? 'ok' : 'info'}>
        {auto ? 'Automatic removal is on. Waiting records are removed by the scheduler.' : 'Automatic removal is off. Nothing is removed until someone does it here.'}
      </p>

      <div className="tiles">
        <Stat icon={Inbox} label="Waiting" value={due.length} tone={due.length ? 'warn' : ''} />
        <Stat icon={CalendarClock} label="Due within 7 days" value={due.filter((d) => daysLeft(d) <= 7).length} />
        <Stat icon={FileText} label="Asked for removal" value={due.filter((d) => d.why === 'request').length} />
        <Stat icon={CircleCheck} label="Removed, last 12 months" value={removed} detail="A count only" />
      </div>

      <div className={picked ? 'cols side-panel' : ''}>
        <Panel icon={Inbox} title="Waiting for removal">
          {due.length === 0 ? <p className="muted">Nothing is waiting.</p> : (
            <div className="scroll">
              <table>
                <thead><tr><th>Person</th><th>Why</th><th>Last contact</th><th>Remove by</th><th /></tr></thead>
                <tbody>
                  {due.map((d) => (
                    <tr key={d.personId} className={d.personId === picked?.personId ? 'selected' : undefined}>
                      <td><b>{d.name}</b></td>
                      <td>{d.why === 'request' ? 'Asked for removal' : 'No recent contact'}</td>
                      <td>{fmtDate(d.lastContact)}</td>
                      <td>
                        {d.why === 'request' ? fmtDate(d.removeBy) : 'Now'}<br />
                        <span className={`tag ${daysLeft(d) < 0 ? 'hot' : 'warn'}`}>{timeLeft(d)}</span>
                      </td>
                      <td><Link className="btn alt small" href={`/privacy?id=${d.personId}`} scroll={false}>Review</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {picked && person && (
          <section className="card" key={person.id}>
            <div className="panelhead">
              <h2><Link href={`/people/${person.id}`}>{person.name}</Link></h2>
              <span className="tag warn">{picked.why === 'request' ? 'Open request' : 'Inactive'}</span>
            </div>
            <p className="muted">
              {person.phone ? fmtPhone(person.phone) : person.email ?? 'No phone or email'}
              {person.activatedAt ? ` · Joined ${fmtDate(person.activatedAt)}` : ''}
            </p>
            <p className="info">
              {person.deletionRequestedAt
                ? <>Asked to have their data removed {fmtWhen(person.deletionRequestedAt)}. Remove it by <b>{fmtDate(picked.removeBy)}</b>.</>
                : <>No contact since {fmtDate(picked.lastContact)}.</>}
            </p>

            <h3>Consent history</h3>
            {history.length === 0 ? <p className="muted">None recorded.</p> : (
              <ul className="timeline">
                {history.map((c) => (
                  <li key={c.id}><b>{c.kind === 'grant' ? 'Agreed to join' : 'Withdrew'}</b><div className="muted">{fmtWhen(c.at)} · {c.recordedBy}</div></li>
                ))}
              </ul>
            )}
            <p><a href={`/people/${person.id}/export`}>Download a copy of their data</a></p>

            <form action={removeData} className="card danger-zone">
              <input type="hidden" name="personId" value={person.id} /><input type="hidden" name="from" value="privacy" />
              <b><TriangleAlert aria-hidden size={18} /> This cannot be undone.</b>
              <p className="muted">Removes name, number, texts, notes, visit places and release date. Counts stay.</p>
              <label className="check"><input type="checkbox" name="sure" /> I understand this cannot be undone</label>
              <p><button className="danger wide">Remove personal data</button></p>
            </form>
          </section>
        )}
      </div>
    </>
  );
}
