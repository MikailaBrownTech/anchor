import Link from 'next/link';
import {
  AlarmClock, Bell, CalendarDays, Inbox, LayoutDashboard, MessageSquare, QrCode, UserPlus, Users, Zap,
} from 'lucide-react';
import { isOpen } from '@/lib/hours';
import { fmtDate, fmtTime, fmtWhen, greeting } from '@/lib/time';
import * as s from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, caseload, listAlerts, todaysVisits } from '@/server/staff';
import { sweep } from '@/server/sweep';
import { FilterList } from '../filter-list';
import { ALERT_LABEL, AlertIcon, AlertTags, cap, isOverdue, Message, ownerText, PageHead, Panel, PriorityTag, Stat, StatusTag, type Flash } from '../ui';

export const dynamic = 'force-dynamic';

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Flash & { show?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  await sweep(ctx, staff.orgId); // timed alerts are brought up to date whenever the list is opened
  const [alerts, rows, today, [org]] = await Promise.all([
    listAlerts(ctx, staff),
    caseload(ctx, staff),
    todaysVisits(ctx, staff),
    ctx.db.select({ hours: s.orgs.hours }).from(s.orgs).where(eq(s.orgs.id, staff.orgId)),
  ]);
  await audit(ctx, staff, 'view.caseload');
  const q = await searchParams;
  const show = q.show === 'overdue' || q.show === 'unclaimed' ? q.show : 'all';
  const now = ctx.now();
  const overdue = alerts.filter((a) => isOverdue(a.alert, now)).length;
  const unclaimed = alerts.filter((a) => a.alert.status === 'open').length;

  return (
    <>
      <Message {...q} />
      <PageHead icon={LayoutDashboard} title={`${greeting(now)}, ${staff.name.split(' ')[0]}`} sub="Alerts, visits and follow-up">
        <span className="muted">{fmtDate(now)} · {fmtTime(now)} in Cleveland</span>
        {org?.hours && (isOpen(org.hours, now) ? <span className="tag good">Staff hours</span> : <span className="tag warn">After hours</span>)}
      </PageHead>

      <div className="tiles">
        <Link href="/caseload"><Stat icon={Bell} label="Open alerts" value={alerts.length} /></Link>
        <Link href="/caseload?show=overdue"><Stat icon={AlarmClock} label="Overdue" value={overdue} tone={overdue ? 'hot' : ''} /></Link>
        <Link href="/caseload?show=unclaimed"><Stat icon={Inbox} label="Not started" value={unclaimed} tone={unclaimed ? 'warn' : ''} /></Link>
        <Link href="/people"><Stat icon={Users} label="People" value={rows.length} /></Link>
      </div>

      <div className="cols dash">
        <Panel icon={Bell} title={`People who need attention (${alerts.length})`}>
          <FilterList
            key={show}
            initial={show}
            label="Search alerts by name, phone or type"
            empty="No open alerts."
            filters={[{ id: 'mine', label: 'Mine' }, { id: 'high', label: 'High priority' }, { id: 'unclaimed', label: 'Not started' }, { id: 'overdue', label: 'Overdue' }]}
            columns={['Priority', 'Alert', 'Person', 'Owner', 'Follow up by', '']}
            items={alerts.map(({ alert, personName, personPhone, ownerName, priority }) => ({
              id: alert.id,
              search: `${personName} ${personPhone ?? ''} ${ALERT_LABEL[alert.kind] ?? alert.kind}`,
              tags: [
                ...(alert.ownerId === staff.id ? ['mine'] : []),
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
        </Panel>

        <div>
          <Panel icon={Zap} title="Quick actions">
            <p><Link className="btn alt wide" href="/people/new"><UserPlus aria-hidden size={18} /> Add a person</Link></p>
            <p><Link className="btn alt wide" href="/cards"><QrCode aria-hidden size={18} /> Print release cards</Link></p>
            <p><Link className="btn alt wide" href="/templates"><MessageSquare aria-hidden size={18} /> Text messages</Link></p>
          </Panel>

          <Panel icon={CalendarDays} title={`Today's visits (${today.length})`}>
            {today.length === 0 && <p className="muted">No visits today.</p>}
            {today.map(({ visit, personName }) => (
              <p key={visit.id} className="row">
                <span>{fmtTime(visit.startsAt)}</span>
                <Link className="grow" href={`/people/${visit.personId}?tab=visits`}>{personName}</Link>
                <span className="muted">{visit.type}{visit.status === 'scheduled' ? '' : ` · ${cap(visit.status)}`}</span>
              </p>
            ))}
          </Panel>

          <Panel icon={Users} title="People" action={<Link href="/people">View all ({rows.length})</Link>}>
            <FilterList
              label="Search people"
              empty="No one yet."
              limit={6}
              columns={['Person', 'Next visit', 'Status']}
              items={rows.map(({ person, openAlerts, nextAt }) => ({
                id: person.id,
                search: `${person.name} ${person.phone ?? ''} ${person.email ?? ''}`,
                node: (
                  <tr>
                    <td><Link href={`/people/${person.id}`}>{person.name}</Link></td>
                    <td>{nextAt ? fmtWhen(nextAt) : <span className="muted">none</span>}</td>
                    <td>{openAlerts ? <span className="tag hot">Needs action</span> : <StatusTag status={person.status} />}</td>
                  </tr>
                ),
              }))}
            />
          </Panel>
        </div>
      </div>
    </>
  );
}
