import Link from 'next/link';
import { CalendarCheck, DoorOpen, TriangleAlert, UserRoundCheck, UserRoundX } from 'lucide-react';
import { fmtDate, fmtWhen } from '@/lib/time';
import { releasePipeline } from '@/server/release';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit } from '@/server/staff';
import { startNow } from '../actions';
import { FilterList } from '../filter-list';
import { Message, PageHead, Panel, Stat, StatusTag, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const when = (days: number) => (days === 0 ? 'today' : days > 0 ? `in ${days} day${days === 1 ? '' : 's'}` : `${-days} day${days === -1 ? '' : 's'} ago`);

export default async function ReleasePage({ searchParams }: { searchParams: Promise<Flash> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const p = await releasePipeline(ctx, staff);
  await audit(ctx, staff, 'view.release');
  return (
    <>
      <Message {...await searchParams} />
      <PageHead icon={DoorOpen} title="Releases" sub="People due out soon and people just out, and whether their first visit is booked. The first week decides a lot." />
      <div className="tiles">
        <Stat icon={DoorOpen} label="Due out in the next 7 days" value={p.dueOut} />
        <Stat icon={UserRoundCheck} label="…with a visit booked" value={p.dueOutBooked} />
        <Stat icon={CalendarCheck} label="…with no visit yet" value={p.dueOutNoVisit} tone={p.dueOutNoVisit ? 'warn' : ''} />
        <Stat icon={UserRoundX} label="Out, no visit booked" value={p.outNoVisit} tone={p.outNoVisit ? 'hot' : ''} />
      </div>
      <Panel icon={DoorOpen} title="Due out in the next 3 weeks, and out in the last 10 days">
        <p className="muted">Add someone before release on the Add a person page, with their release date. Nothing is texted or emailed until that day, then their first messages go out and their check-ins begin.</p>
        <FilterList
          label="Search by name or case manager"
          empty="No one is due out or just out. Add a person with a release date to see them here."
          filters={[{ id: 'soon', label: 'Due out' }, { id: 'out', label: 'Out' }, { id: 'novisit', label: 'No visit booked' }, { id: 'held', label: 'Texts held' }, { id: 'barriers', label: 'Has barriers' }]}
          columns={['Person', 'Release', 'First visit', 'Barriers', 'Case manager', 'Texting', '']}
          items={p.rows.map(({ person, daysToRelease, firstVisit, openBarriers, caseManager }) => ({
            id: person.id,
            search: `${person.name} ${caseManager ?? ''}`,
            sort: { Person: person.name, Release: person.releasedOn ? String(person.releasedOn) : null, 'First visit': firstVisit ? new Date(firstVisit.startsAt).getTime() : null, Barriers: openBarriers, 'Case manager': caseManager ?? '' },
            tags: [daysToRelease >= 0 ? 'soon' : 'out', ...(firstVisit ? [] : ['novisit']), ...(person.releaseHold ? ['held'] : []), ...(openBarriers ? ['barriers'] : [])],
            node: (
              <tr>
                <td><Link href={`/people/${person.id}`}>{person.name}</Link> <StatusTag status={person.status} /></td>
                <td>{fmtDate(person.releasedOn!)}<div className="muted">{when(daysToRelease)}</div></td>
                <td>{firstVisit ? <>{fmtWhen(firstVisit.startsAt)}{firstVisit.status !== 'scheduled' && <div className="muted">{firstVisit.status}</div>}</> : <span className="tag hot">None booked</span>}</td>
                <td>{openBarriers ? <Link href={`/people/${person.id}?tab=barriers`}><span className="tag warn">{openBarriers} open</span></Link> : <span className="muted">none</span>}</td>
                <td>{caseManager ?? <span className="muted">Not assigned</span>}</td>
                <td>{person.releaseHold ? <span className="tag warn">Held until release</span> : <span className="tag good">Started</span>}</td>
                <td>
                  <span className="row" style={{ gap: 6 }}>
                    {!firstVisit && <Link className="btn small" href={`/people/${person.id}?tab=visits`}>Book visit</Link>}
                    {person.releaseHold && (
                      <form action={startNow}>
                        <input type="hidden" name="personId" value={person.id} /><input type="hidden" name="back" value="/release" />
                        <button className="alt small">They are out now</button>
                      </form>
                    )}
                  </span>
                </td>
              </tr>
            ),
          }))}
        />
      </Panel>
      <p className="info"><TriangleAlert aria-hidden size={16} style={{ verticalAlign: '-3px' }} /> &quot;They are out now&quot; sends their first messages straight away, so use it only once you know they are out.</p>
    </>
  );
}
