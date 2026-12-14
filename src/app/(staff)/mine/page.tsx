import Link from 'next/link';
import { Bell, UserRound, Users } from 'lucide-react';
import { fmtWhen } from '@/lib/time';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, caseload, listAlerts } from '@/server/staff';
import { AlertTable } from '../alert-table';
import { Message, PageHead, Panel, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export default async function MyCaseloadPage({ searchParams }: { searchParams: Promise<Flash> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const [all, rows] = await Promise.all([listAlerts(ctx, staff), caseload(ctx, staff)]);
  const mine = all.filter((a) => a.alert.ownerId === staff.id);
  await audit(ctx, staff, 'view.mine');
  // The people assigned to me, with anyone whose alert I own, once each.
  const assigned = rows.filter((r) => r.person.caseManagerId === staff.id);
  const dueBy = new Map(mine.map((a) => [a.alert.personId, a.alert.dueAt] as const));
  return (
    <>
      <Message {...await searchParams} />
      <PageHead icon={UserRound} title={`My caseload`} sub={`Alerts assigned to ${staff.name.split(' ')[0]}`} />
      <Panel id="my-alerts" icon={Bell} title={`My alerts (${mine.length})`}>
        <AlertTable alerts={mine} staff={staff} now={ctx.now()} empty="Nothing is assigned to you. New alerts go to the case manager with the fewest open." />
      </Panel>
      <Panel icon={Users} title={`My people (${assigned.length})`}>
        {assigned.length === 0 && <p className="muted">No one is assigned to you yet. A program manager can assign people from their page.</p>}
        <ul className="todo">
          {assigned.map(({ person, openAlerts, nextAt }) => (
            <li key={person.id}>
              <Link href={`/people/${person.id}`}><b>{person.name}</b></Link>
              {openAlerts > 0 && <span className="tag hot">{openAlerts} open alert{openAlerts === 1 ? '' : 's'}</span>}
              <span className="muted">
                {nextAt ? `Next visit ${fmtWhen(nextAt)}` : 'No visit booked'}
                {dueBy.get(person.id) ? ` · follow up by ${fmtWhen(dueBy.get(person.id)!)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
