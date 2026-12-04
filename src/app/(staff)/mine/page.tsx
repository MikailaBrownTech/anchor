import Link from 'next/link';
import { Bell, UserRound, Users } from 'lucide-react';
import { fmtWhen } from '@/lib/time';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, listAlerts } from '@/server/staff';
import { AlertTable } from '../alert-table';
import { Message, PageHead, Panel, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export default async function MyCaseloadPage({ searchParams }: { searchParams: Promise<Flash> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const all = await listAlerts(ctx, staff);
  const mine = all.filter((a) => a.alert.ownerId === staff.id);
  await audit(ctx, staff, 'view.mine');
  // The people behind my open alerts, once each, with their most urgent alert first.
  const seen = new Set<number>();
  const people = mine.filter((a) => (seen.has(a.alert.personId) ? false : (seen.add(a.alert.personId), true)));
  return (
    <>
      <Message {...await searchParams} />
      <PageHead icon={UserRound} title={`My caseload`} sub={`Alerts assigned to ${staff.name.split(' ')[0]}`} />
      <Panel icon={Bell} title={`My alerts (${mine.length})`}>
        <AlertTable alerts={mine} staff={staff} now={ctx.now()} empty="Nothing is assigned to you. New alerts go to the case manager with the fewest open." />
      </Panel>
      <Panel icon={Users} title={`People I am working with (${people.length})`}>
        {people.length === 0 && <p className="muted">No one yet.</p>}
        <ul className="todo">
          {people.map((a) => (
            <li key={a.alert.personId}>
              <Link href={`/people/${a.alert.personId}`}><b>{a.personName}</b></Link>
              <span className="muted">{a.alert.dueAt ? `Follow up by ${fmtWhen(a.alert.dueAt)}` : 'No due time'}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
