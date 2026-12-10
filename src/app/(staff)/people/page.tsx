import Link from 'next/link';
import { Archive, UserPlus, Users } from 'lucide-react';
import { fmtPhone } from '@/lib/phone';
import { fmtDate, fmtWhen } from '@/lib/time';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, caseload, staffNames } from '@/server/staff';
import { awaitingEnrollment, stageText } from '@/server/waiting';
import { closedCases } from '@/server/close-case';
import { FilterList } from '../filter-list';
import { Avatar, PageHead, StatusTag } from '../ui';

export const dynamic = 'force-dynamic';

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const [rows, waiting, names, closed] = await Promise.all([caseload(ctx, staff), awaitingEnrollment(ctx, staff), staffNames(ctx, staff), closedCases(ctx, staff)]);
  const waitingBy = new Map(waiting.map((w) => [w.person.id, w]));
  const show = (await searchParams).show === 'waiting' ? 'waiting' : 'all';
  await audit(ctx, staff, 'view.people');

  return (
    <>
      <PageHead icon={Users} title={`Everyone (${rows.length})`} sub="People who have not texted STOP, withdrawn or had their case closed. Those needing action are first.">
        <Link className="btn" href="/people/new"><UserPlus aria-hidden size={18} /> Add a person</Link>
      </PageHead>
      <div className="card">
        <FilterList
          key={show}
          initial={show}
          label="Search by name, phone, email or case manager"
          empty="No one yet."
          filters={[
            { id: 'waiting', label: 'Waiting to enroll' }, { id: 'action', label: 'Needs action' }, { id: 'active', label: 'Active' }, { id: 'pending', label: 'Pending' },
            { id: 'paused', label: 'Paused' }, { id: 'unreachable', label: 'Unreachable' },
          ]}
          columns={['Person', 'Case manager', 'Contact', 'Next visit', 'Status']}
          items={rows.map(({ person, openAlerts, nextAt }) => ({
            id: person.id,
            search: `${person.name} ${person.phone ?? ''} ${person.email ?? ''} ${person.caseManagerId ? names.get(person.caseManagerId) ?? '' : ''}`,
            sort: { Person: person.name, 'Case manager': person.caseManagerId ? names.get(person.caseManagerId) ?? '' : '', 'Next visit': nextAt?.getTime(), Status: person.status },
            tags: [person.status, ...(openAlerts ? ['action'] : []), ...(waitingBy.has(person.id) ? ['waiting'] : [])],
            node: (
              <tr>
                <td>
                  <span className="row" style={{ justifyContent: 'flex-start', flexWrap: 'nowrap' }}>
                    <Avatar name={person.name} />
                    <Link href={`/people/${person.id}`}>{person.name}</Link>
                  </span>
                </td>
                <td>{person.caseManagerId ? names.get(person.caseManagerId) ?? '' : <span className="muted">Not assigned</span>}</td>
                <td>{person.phone ? fmtPhone(person.phone) : person.email ?? <span className="muted">No phone or email</span>}</td>
                <td>{nextAt ? fmtWhen(nextAt) : <span className="muted">none</span>}</td>
                <td>
                  <span className="tags">
                    <StatusTag status={person.status} />
                    {openAlerts > 0 && <span className="tag hot">Needs action</span>}
                    {waitingBy.has(person.id) && <span className="tag warn">{stageText(waitingBy.get(person.id)!)}</span>}
                  </span>
                </td>
              </tr>
            ),
          }))}
        />
      </div>
      {closed.length > 0 && (
        <details className="card more" id="closed">
          <summary><Archive aria-hidden size={18} /> Closed cases ({closed.length})</summary>
          <p className="muted">Not texted and not on any working list. Open one to read the closing note or reopen it.</p>
          <ul className="todo">
            {closed.map((p) => (
              <li key={p.id}>
                <Link href={`/people/${p.id}`}><b>{p.name}</b></Link>
                <span className="muted grow">{p.closeReason ?? 'Closed'}</span>
                {p.closedAt && <span className="muted">{fmtDate(p.closedAt)}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
