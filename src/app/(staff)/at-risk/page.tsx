import Link from 'next/link';
import { CalendarX2, HeartHandshake, MessageSquareOff, UserRoundX, Users } from 'lucide-react';
import { fmtDate } from '@/lib/time';
import { needsAttention, type RiskKind } from '@/server/at-risk';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, staffNames } from '@/server/staff';
import { reachOutFromList } from '../actions';
import { FilterList } from '../filter-list';
import { Avatar, Message, PageHead, Stat, StatusTag, type Flash } from '../ui';

export const dynamic = 'force-dynamic';

const KIND_LABEL: Record<RiskKind, string> = {
  missed: 'Missed a visit',
  no_visit: 'No visit booked',
  not_answering: 'Not answering',
};

// People who may be slipping away: no alert is open for them, but the records show no next step in place.
export default async function AtRiskPage({ searchParams }: { searchParams: Promise<Flash & { show?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const [list, names] = await Promise.all([needsAttention(ctx, staff), staffNames(ctx, staff)]);
  const q = await searchParams;
  await audit(ctx, staff, 'view.at_risk');
  const count = (k: RiskKind) => list.filter((r) => r.kinds.includes(k)).length;
  const mine = list.filter((r) => r.person.caseManagerId === staff.id).length;
  const show = q.show === 'mine' || (q.show && q.show in KIND_LABEL) ? q.show : 'all';

  return (
    <>
      <Message {...q} />
      <PageHead icon={HeartHandshake} title={`May be slipping away (${list.length})`}
        sub="No alert is open for these people, but nothing is in place for their next step. Reach out before it becomes a crisis. Worked out from the records: nothing here is about health." />

      <div className="tiles">
        <Stat icon={Users} label="Everyone listed" value={list.length} detail={`${mine} on your caseload`} />
        <Stat icon={CalendarX2} label="Missed a visit" value={count('missed')} detail="in the last 30 days, nothing booked" tone={count('missed') ? 'warn' : ''} />
        <Stat icon={UserRoundX} label="No visit booked" value={count('no_visit')} detail="joined 2+ days ago" tone={count('no_visit') ? 'warn' : ''} />
        <Stat icon={MessageSquareOff} label="Not answering" value={count('not_answering')} detail="several messages unanswered" tone={count('not_answering') ? 'hot' : ''} />
      </div>

      <div className="card">
        <FilterList
          key={show}
          initial={show}
          label="Search by name or case manager"
          empty="No one is slipping away right now. Everyone has a next step or an open alert."
          filters={[
            { id: 'mine', label: 'My caseload' },
            ...(Object.keys(KIND_LABEL) as RiskKind[]).map((k) => ({ id: k, label: KIND_LABEL[k] })),
          ]}
          columns={['Person', 'Why', 'Case manager', 'Joined', '']}
          items={list.map(({ person, reasons, kinds, score, canReach }) => {
            const cm = person.caseManagerId ? names.get(person.caseManagerId) ?? '' : '';
            return {
              id: person.id,
              search: `${person.name} ${cm}`,
              sort: { Person: person.name, 'Case manager': cm, Joined: person.activatedAt?.getTime() },
              tags: [...kinds, ...(person.caseManagerId === staff.id ? ['mine'] : [])],
              node: (
                <tr>
                  <td>
                    <span className="row" style={{ justifyContent: 'flex-start', flexWrap: 'nowrap' }}>
                      <Avatar name={person.name} />
                      <Link href={`/people/${person.id}`}>{person.name}</Link>
                    </span>
                    <span className="tags">
                      <StatusTag status={person.status} />
                      {score >= 5 && <span className="tag hot">Most worrying</span>}
                    </span>
                  </td>
                  <td>{reasons.join('. ')}.</td>
                  <td>{cm || <span className="muted">Not assigned</span>}</td>
                  <td>{person.activatedAt ? fmtDate(person.activatedAt) : <span className="muted">not yet</span>}</td>
                  <td>
                    <span className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                      {canReach ? (
                        <form action={reachOutFromList}>
                          <input type="hidden" name="personId" value={person.id} />
                          <button className="alt small">{person.phone ? 'Offer a time (texts them)' : 'Reach out (emails them)'}</button>
                        </form>
                      ) : <span className="muted">Call them</span>}
                      <Link className="btn alt small" href={`/people/${person.id}?tab=visits`}>Book a visit</Link>
                      <Link className="btn alt small" href={`/people/${person.id}?tab=settings#close`}>Close case</Link>
                    </span>
                  </td>
                </tr>
              ),
            };
          })}
        />
      </div>
    </>
  );
}
