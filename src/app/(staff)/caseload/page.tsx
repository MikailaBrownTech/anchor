import Link from 'next/link';
import {
  AlarmClock, BarChart3, Bell, CalendarDays, HeartHandshake, Inbox, ListChecks, LayoutDashboard, Mail, MessageSquare, QrCode, Smartphone, UserPlus, Users, Zap,
} from 'lucide-react';
import { isOpen } from '@/lib/hours';
import { simEnabled } from '@/lib/sim';
import { withTimeout } from '@/lib/timeout';
import { fmtDate, fmtTime, fmtWhen, greeting } from '@/lib/time';
import * as s from '@/db/schema';
import { eq } from 'drizzle-orm';
import { needsAttention } from '@/server/at-risk';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, canManage, caseload, listAlerts, todaysVisits } from '@/server/staff';
import { weeklySummary } from '@/server/summary';
import { todoList } from '@/server/todo';
import { sweep } from '@/server/sweep';
import { reachOutTo, setEmailAlertsAction } from '../actions';
import { FilterList } from '../filter-list';
import { ALERT_LABEL, AlertIcon, AlertTags, cap, isOverdue, Message, ownerText, PageHead, Panel, PriorityTag, Stat, StatusTag, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30; // seconds: fail soon rather than hang for minutes

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Flash & { show?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  // Each part has a limit and a name, so a stuck one shows up in the logs by name instead of hanging the page.
  const T = <V,>(label: string, work: PromiseLike<V>) => withTimeout(`caseload: ${label}`, work, 8000);
  // Timed alerts are brought up to date whenever the list is opened. If that is slow, the list still opens.
  try {
    await sweep(ctx, staff.orgId);
  } catch (e) {
    console.error('[anchor]', (e as Error).message);
  }
  const [todos, slipping, week, alerts, rows, today, [org]] = await Promise.all([
    T('todoList', todoList(ctx, staff)),
    T('needsAttention', needsAttention(ctx, staff)),
    canManage(staff) ? T('weeklySummary', weeklySummary(ctx, staff)) : null,
    T('listAlerts', listAlerts(ctx, staff)),
    T('caseload', caseload(ctx, staff)),
    T('todaysVisits', todaysVisits(ctx, staff)),
    T('org', ctx.db.select({ hours: s.orgs.hours }).from(s.orgs).where(eq(s.orgs.id, staff.orgId))),
  ]);
  await T('audit', audit(ctx, staff, 'view.caseload'));
  const q = await searchParams;
  const show = ['overdue', 'unclaimed', 'mine', 'high', 'unassigned'].includes(q.show ?? '') ? q.show! : 'all';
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
        <Link href="/caseload?show=overdue#alerts"><Stat icon={AlarmClock} label="Overdue" value={overdue} tone={overdue ? 'hot' : ''} /></Link>
        <Link href="/caseload?show=unclaimed#alerts"><Stat icon={Inbox} label="Not started" value={unclaimed} tone={unclaimed ? 'warn' : ''} /></Link>
        <Link href="/people"><Stat icon={Users} label="People" value={rows.length} /></Link>
      </div>

      <div className="cols dash">
        <div>
        <Panel icon={ListChecks} title={`To do today (${todos.length})`}>
          {todos.length === 0 && <p className="muted">Nothing is waiting. Nice work.</p>}
          <ul className="todo">
            {todos.slice(0, 8).map((t) => (
              <li key={t.id}>
                <Link href={t.href}>{t.label}</Link>
                {t.urgent && <span className="tag hot">Urgent</span>}
                {t.detail && <span className="muted">{t.detail}</span>}
              </li>
            ))}
          </ul>
          {todos.length > 8 && (
            <details>
              <summary>Show {todos.length - 8} more</summary>
              <ul className="todo">
                {todos.slice(8).map((t) => (
                  <li key={t.id}><Link href={t.href}>{t.label}</Link>{t.detail && <span className="muted">{t.detail}</span>}</li>
                ))}
              </ul>
            </details>
          )}
        </Panel>

        {week && (
          <Panel icon={BarChart3} title="The last 7 days" action={<Link href="/outcomes?days=7">Outcomes</Link>}>
            <dl className="week">
              <div><dt>Joined</dt><dd>{week.joined}</dd></div>
              <div><dt>Treatment visits kept</dt><dd>{week.kept}</dd></div>
              <div><dt>Treatment visits missed</dt><dd>{week.missed}</dd></div>
              <div><dt>Self-reported, to check</dt><dd>{week.unchecked}</dd></div>
              <div><dt>Alerts raised</dt><dd>{week.raised}</dd></div>
              <div><dt>Closed by staff</dt><dd>{week.closedByStaff}</dd></div>
              <div><dt>Closed automatically</dt><dd>{week.closedAutomatically}</dd></div>
              <div><dt>Check-ins sent</dt><dd>{week.checkIns}</dd></div>
              <div><dt>Asked for support</dt><dd>{week.askedForSupport}</dd></div>
            </dl>
            <p className="muted">
              Open now: {week.openNow} ({week.overdueNow} overdue).
              {week.load.map((m) => ` ${m.name}: ${m.open}.`).join('')}
              {week.unassigned > 0 ? ` Unassigned: ${week.unassigned}.` : ''}
            </p>
          </Panel>
        )}

        {slipping.length > 0 && (
          <Panel id="attention" icon={HeartHandshake} title={`May be slipping away (${slipping.length})`}>
            <p className="muted">No alert is open for these people. Reaching out takes one tap.</p>
            <ul className="todo">
              {slipping.slice(0, 6).map(({ person, reasons, canReach }) => (
                <li key={person.id}>
                  <Link href={`/people/${person.id}`}><b>{person.name}</b></Link>
                  <span className="muted grow">{reasons.join('. ')}</span>
                  {canReach && (
                    <form action={reachOutTo}>
                      <input type="hidden" name="personId" value={person.id} />
                      <button className="alt small">{person.phone ? 'Offer a time (messages them)' : 'Reach out (emails them)'}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {slipping.length > 6 && (
              <details>
                <summary>Show {slipping.length - 6} more</summary>
                <ul className="todo">
                  {slipping.slice(6).map(({ person, reasons }) => (
                    <li key={person.id}><Link href={`/people/${person.id}`}><b>{person.name}</b></Link><span className="muted">{reasons.join('. ')}</span></li>
                  ))}
                </ul>
              </details>
            )}
          </Panel>
        )}

        <Panel id="alerts" icon={Bell} title={`People who need attention (${alerts.length})`}>
          <FilterList
            key={show}
            initial={show}
            label="Search alerts by name, phone or type"
            empty="No open alerts."
            filters={[{ id: 'mine', label: 'Mine' }, { id: 'unassigned', label: 'Unassigned' }, { id: 'high', label: 'High priority' }, { id: 'unclaimed', label: 'Not started' }, { id: 'overdue', label: 'Overdue' }]}
            columns={['Priority', 'Alert', 'Person', 'Owner', 'Follow up by', '']}
            items={alerts.map(({ alert, personName, personPhone, ownerName, priority }) => ({
              id: alert.id,
              search: `${personName} ${personPhone ?? ''} ${ALERT_LABEL[alert.kind] ?? alert.kind}`,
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
        </Panel>
        </div>

        <div>
          <Panel icon={Zap} title="Quick actions">
            <p><Link className="btn alt wide" href="/people/new"><UserPlus aria-hidden size={18} /> Add a person</Link></p>
            <p><Link className="btn alt wide" href="/cards"><QrCode aria-hidden size={18} /> Print release cards</Link></p>
            <p><Link className="btn alt wide" href="/templates"><MessageSquare aria-hidden size={18} /> Text messages</Link></p>
            {simEnabled() && <p><Link className="btn alt wide" href="/sim"><Smartphone aria-hidden size={18} /> Phone simulator (demo)</Link></p>}
          </Panel>

          <Panel icon={Mail} title="Email alerts">
            <form action={setEmailAlertsAction}>
              <p className="muted">
                {staff.notifyEmail
                  ? 'You get an email when a high priority alert arrives, and a short summary each staffed morning. The emails have no names.'
                  : 'Off. You will not be emailed about urgent alerts.'}
              </p>
              <input type="hidden" name="on" value={staff.notifyEmail ? 'no' : 'yes'} />
              <button className="alt small">{staff.notifyEmail ? 'Turn off' : 'Turn on'}</button>
            </form>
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
