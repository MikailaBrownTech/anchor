import Link from 'next/link';
import { UserRoundPlus } from 'lucide-react';
import { fmtPhone } from '@/lib/phone';
import { fmtWhen } from '@/lib/time';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, staffNames } from '@/server/staff';
import { awaitingEnrollment, stageText } from '@/server/waiting';
import { FilterList } from '../filter-list';
import { Avatar, PageHead, Panel } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export default async function EnrollmentPage() {
  const staff = await requireStaff();
  const ctx = getCtx();
  const [waiting, names] = await Promise.all([awaitingEnrollment(ctx, staff), staffNames(ctx, staff)]);
  await audit(ctx, staff, 'view.enrollment');
  const count = (stage: string) => waiting.filter((w) => w.stage === stage).length;
  return (
    <>
      <PageHead
        icon={UserRoundPlus}
        title={`Enrollment (${waiting.length})`}
        sub="People who joined or were added and have no treatment visit yet. Book their treatment visit to enroll and refer them."
      />
      <div className="tiles">
        <div className="tile"><div><div className="tile-label">Call or visit booked</div><b>{count('booked')}</b></div></div>
        <div className="tile"><div><div className="tile-label">Choosing a time</div><b>{count('choosing')}</b></div></div>
        <div className="tile"><div><div className="tile-label">No time chosen yet</div><b>{count('not started')}</b></div></div>
        <div className="tile"><div><div className="tile-label">Has not said YES</div><b>{count('has not said YES')}</b></div></div>
      </div>
      <Panel icon={UserRoundPlus} title="Waiting to enroll">
        <FilterList
          label="Search by name, phone or email"
          empty="No one is waiting."
          filters={[{ id: 'new', label: 'Joined in the last 2 days' }, { id: 'booked', label: 'Booked' }, { id: 'choosing', label: 'Choosing a time' }, { id: 'not started', label: 'No time chosen' }, { id: 'has not said YES', label: 'Has not said YES' }]}
          columns={['Person', 'Joined', 'Case manager', 'Contact', 'Asked for', 'When', 'Status', '']}
          items={waiting.map((w) => {
          const fresh = ctx.now().getTime() - w.person.createdAt.getTime() <= 2 * 86_400_000;
          return {
            id: w.person.id,
            search: `${w.person.name} ${w.person.phone ?? ''} ${w.person.email ?? ''}`,
            sort: { Person: w.person.name, Joined: w.person.createdAt.getTime(), 'Case manager': w.person.caseManagerId ? names.get(w.person.caseManagerId) ?? '' : '', 'Asked for': w.wants ?? '', When: w.contactAt?.getTime(), Status: stageText(w) },
            tags: [w.stage, ...(fresh ? ['new'] : [])],
            node: (
              <tr className={fresh ? 'newrow' : undefined}>
                <td>
                  <span className="row" style={{ justifyContent: 'flex-start', flexWrap: 'nowrap' }}>
                    <Avatar name={w.person.name} />
                    <Link href={`/people/${w.person.id}`}>{w.person.name}</Link>
                    {fresh && <span className="tag newbie">★ New</span>}
                  </span>
                </td>
                <td>{fmtWhen(w.person.createdAt)}</td>
                <td>{w.person.caseManagerId ? names.get(w.person.caseManagerId) ?? '' : <span className="muted">Not assigned</span>}</td>
                <td>{w.person.phone ? fmtPhone(w.person.phone) : w.person.email ?? <span className="muted">None</span>}</td>
                <td>{w.wants === 'phone' ? 'Phone call' : w.wants === 'visit' ? 'Visit' : <span className="muted">Not chosen</span>}</td>
                <td>{w.contactAt ? fmtWhen(w.contactAt) : <span className="muted">none</span>}</td>
                <td><span className={`tag ${w.stage === 'booked' ? 'good' : 'warn'}`}>{stageText(w)}</span></td>
                <td><Link className="btn small" href={`/people/${w.person.id}?tab=visits`}>Book visit</Link></td>
              </tr>
            ),
          };
          })}
        />
      </Panel>
    </>
  );
}
