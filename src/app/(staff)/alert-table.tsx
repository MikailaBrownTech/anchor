import Link from 'next/link';
import type { Staff } from '@/server/staff';
import type { listAlerts } from '@/server/staff';
import { fmtWhen } from '@/lib/time';
import { FilterList } from './filter-list';
import { ALERT_LABEL, AlertIcon, AlertTags, isOverdue, ownerText, PriorityTag } from './ui';

/** The alert table used on the full alerts page and My caseload. */
export function AlertTable({ alerts, staff, now, initial = 'all', empty = 'No open alerts.' }: {
  alerts: Awaited<ReturnType<typeof listAlerts>>; staff: Staff; now: Date; initial?: string; empty?: string;
}) {
  return (
    <FilterList
      key={initial}
      initial={initial}
      label="Search alerts by name, phone or type"
      empty={empty}
      filters={[{ id: 'mine', label: 'Mine' }, { id: 'unassigned', label: 'Unassigned' }, { id: 'high', label: 'High priority' }, { id: 'unclaimed', label: 'Not started' }, { id: 'overdue', label: 'Overdue' }]}
      columns={['Priority', 'Alert', 'Person', 'Owner', 'Follow up by', '']}
      items={alerts.map(({ alert, personName, personPhone, ownerName, priority }) => ({
        id: alert.id,
        search: `${personName} ${personPhone ?? ''} ${ALERT_LABEL[alert.kind] ?? alert.kind}`,
        sort: { Priority: { High: 0, Medium: 1, Low: 2 }[priority], Alert: ALERT_LABEL[alert.kind] ?? alert.kind, Person: personName, Owner: ownerName ?? '', 'Follow up by': alert.dueAt?.getTime() },
        tags: [
          ...(alert.ownerId === staff.id ? ['mine'] : []),
          ...(alert.ownerId === null ? ['unassigned'] : []),
          ...(priority === 'High' ? ['high'] : []),
          ...(alert.status === 'open' ? ['unclaimed'] : []),
          ...(isOverdue(alert, now) ? ['overdue'] : []),
        ],
        node: (
          <tr>
            <td><PriorityTag priority={priority} /></td>
            <td>
              <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                <AlertIcon kind={alert.kind} />
                <div>
                  <b>{ALERT_LABEL[alert.kind] ?? alert.kind}</b>
                  <div className="muted">{alert.reason}</div>
                  <span className="tags"><AlertTags alert={alert} now={now} /></span>
                  <div className="muted">Raised {fmtWhen(alert.createdAt)}</div>
                </div>
              </div>
            </td>
            <td><Link href={`/people/${alert.personId}`}>{personName}</Link></td>
            <td><span className={`tag ${alert.status === 'open' ? 'warn' : ''}`}>{ownerText(alert.status, ownerName)}</span></td>
            <td>{alert.dueAt ? fmtWhen(alert.dueAt) : <span className="muted">none</span>}</td>
            <td><Link className="btn small" href={`/alerts/${alert.id}`}>Open</Link></td>
          </tr>
        ),
      }))}
    />
  );
}
