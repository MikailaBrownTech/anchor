import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  AlarmClock, BarChart3, DoorOpen, Bell, CalendarDays, HeartHandshake, Inbox, ListChecks, LayoutDashboard, Mail, MessageSquare, QrCode, Smartphone, UserPlus, UserRoundPlus, Users, Zap,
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
import { awaitingEnrollment, stageText } from '@/server/waiting';
import { aiEnabled } from '@/server/ai';
import { WeeklyBrief } from '../ai-helpers';
import { reachOutTo, setEmailAlertsAction } from '../actions';
import { FilterList } from '../filter-list';
import { ALERT_LABEL, AlertIcon, AlertTags, cap, isOverdue, Message, ownerText, PageHead, Panel, PriorityTag, Stat, StatusTag, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30; // seconds: fail soon rather than hang for minutes

/** A section that starts closed, so the page shows only what needs doing now. */
function More({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <details className="card more">
      <summary><Icon aria-hidden size={18} /> {title}</summary>
      {children}
    </details>
  );
}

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
  const [todos, slipping, week, alerts, rows, today, waiting, [org]] = await Promise.all([
    T('todoList', todoList(ctx, staff)),
    T('needsAttention', needsAttention(ctx, staff)),
    canManage(staff) ? T('weeklySummary', weeklySummary(ctx, staff)) : null,
    T('listAlerts', listAlerts(ctx, staff)),
    T('caseload', caseload(ctx, staff)),
    T('todaysVisits', todaysVisits(ctx, staff)),
    T('awaitingEnrollment', awaitingEnrollment(ctx, staff)),
    T('org', ctx.db.select({ hours: s.orgs.hours }).from(s.orgs).where(eq(s.orgs.id, staff.orgId))),
  ]);
  await T('audit', audit(ctx, staff, 'view.caseload'));
  const q = await searchParams;
  const show = ['overdue', 'unclaimed', 'mine', 'high', 'unassigned'].includes(q.show ?? '') ? q.show! : 'all';
  const now = ctx.now();
  const overdue = alerts.filter((a) => isOverdue(a.alert, now)).length;
  const unclaimed = alerts.filter((a) => a.alert.status === 'open').length;

  const ALERT_ITEMS = alerts.map(({ alert, personName, personPhone, ownerName, priority }) => ({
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
              }));

  return (
    <>
      <Message {...q} />
      <PageHead icon={LayoutDashboard} title={`${greeting(now)}, ${staff.name.split(' ')[0]}`} sub="What needs doing today">
        <span className="muted">{fmtDate(now)} · {fmtTime(now)} in Cleveland</span>
        {org?.hours && (isOpen(org.hours, now) ? <span className="tag good">Staff hours</span> : <span className="tag warn">After hours</span>)}
      </PageHead>

      <div className="tiles">
        <Link href="/alerts"><Stat icon={Bell} label="Open alerts" value={alerts.length} /></Link>
        <Link href="/caseload?show=overdue#alerts"><Stat icon={AlarmClock} label="Overdue" value={overdue} tone={overdue ? 'hot' : ''} /></Link>
        <Link href="/caseload?show=unclaimed#alerts"><Stat icon={Inbox} label="Not started" value={unclaimed} tone={unclaimed ? 'warn' : ''} /></Link>
        <Link href="/enrollment"><Stat icon={UserRoundPlus} label="Waiting to enroll" value={waiting.length} tone={waiting.length ? 'warn' : ''} /></Link>
      </div>

      <div className="cols dash">
        <div className="stack">
          <div className="cols two">
          <Panel icon={ListChecks} title={`To do today (${todos.length})`}>
            {todos.length === 0 && <p className="muted">Nothing is waiting. Nice work.</p>}
            <ul className="todo">
              {todos.slice(0, 5).map((t) => (
                <li key={t.id}>
                  <Link href={t.href}>{t.label}</Link>
                  {t.urgent && <span className="tag hot">Urgent</span>}
                  {t.detail && <span className="muted">{t.detail}</span>}
                </li>
              ))}
            </ul>
            {todos.length > 5 && (
              <details>
                <summary>Show {todos.length - 5} more</summary>
                <ul className="todo">
                  {todos.slice(5).map((t) => (
                    <li key={t.id}><Link href={t.href}>{t.label}</Link>{t.detail && <span className="muted">{t.detail}</span>}</li>
                  ))}
                </ul>
              </details>
            )}
          </Panel>

          <Panel icon={CalendarDays} title={`Today's visits (${today.length})`} action={<Link href="/calendar">Calendar</Link>}>
            {today.length === 0 && <p className="muted">No visits today.</p>}
            <ul className="agenda">
              {today.map(({ visit, personName }) => (
                <li key={visit.id}>
                  <time>{fmtTime(visit.startsAt)}</time>
                  <Link href={`/people/${visit.personId}?tab=visits`}>{personName}</Link>
                  <span className="muted">{visit.type}{visit.status === 'scheduled' ? '' : ` · ${cap(visit.status)}`}</span>
                </li>
              ))}
            </ul>
          </Panel>
          </div>

          <Panel id="alerts" icon={Bell} title={`People who need attention (${alerts.length})`}>
            <FilterList
              key={show}
              initial={show}
              label="Search alerts by name, phone or type"
              empty="No open alerts."
              limit={8}
              filters={[{ id: 'mine', label: 'Mine' }, { id: 'unassigned', label: 'Unassigned' }, { id: 'high', label: 'High priority' }, { id: 'unclaimed', label: 'Not started' }, { id: 'overdue', label: 'Overdue' }]}
              columns={['Priority', 'Alert', 'Person', 'Owner', 'Follow up by', '']}
              items={ALERT_ITEMS}
            />
          </Panel>
        </div>

        <div className="stack">
          <Panel icon={Zap} title="Quick actions">
            <div className="quick">
              <Link className="btn alt" href="/people/new"><UserPlus aria-hidden size={18} /> Add a person</Link>
              <Link className="btn alt" href="/cards"><QrCode aria-hidden size={18} /> Release cards</Link>
              <Link className="btn alt" href="/templates"><MessageSquare aria-hidden size={18} /> Text messages</Link>
              {simEnabled() ? <Link className="btn alt" href="/sim"><Smartphone aria-hidden size={18} /> Phone simulator</Link> : <Link className="btn alt" href="/release"><DoorOpen aria-hidden size={18} /> Releases</Link>}
            </div>
          </Panel>

          <Panel
            id="waiting"
            icon={UserRoundPlus}
            title={`Waiting to enroll (${waiting.length})`}
            action={waiting.length > 5 ? <Link href="/enrollment">View all</Link> : undefined}
          >
            <p className="muted">Joined by text or added by staff, with no treatment visit yet. A phone call or visit with a case manager gets them enrolled and referred.</p>
            {waiting.length === 0 && <p className="muted">No one is waiting.</p>}
            <ul className="todo">
              {waiting.slice(0, 5).map((w) => (
                <li key={w.person.id}>
                  <Link href={`/people/${w.person.id}`}><b>{w.person.name}</b></Link>
                  <span className={`tag ${w.stage === 'booked' ? 'good' : 'warn'}`}>{stageText(w)}</span>
                  {w.contactAt && <span className="muted">{fmtWhen(w.contactAt)}</span>}
                </li>
              ))}
            </ul>
          </Panel>

          {slipping.length > 0 && (
            <More icon={HeartHandshake} title={`May be slipping away (${slipping.length})`}>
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
              <p><Link className="btn alt small" href="/at-risk">See all {slipping.length}{slipping.length > 6 ? ` (${slipping.length - 6} more)` : ''}</Link></p>
            </More>
          )}

          {week && (
            <More icon={BarChart3} title="The last 7 days">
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
              <p><Link href="/outcomes?days=7">Open Outcomes</Link></p>
              {aiEnabled() && <WeeklyBrief enabled />}
            </More>
          )}

          <More icon={Mail} title="Email alerts">
            <form action={setEmailAlertsAction}>
              <p className="muted">
                {staff.notifyEmail
                  ? 'You get an email when a high priority alert arrives, and a short summary each staffed morning. The emails have no names.'
                  : 'Off. You will not be emailed about urgent alerts.'}
              </p>
              <input type="hidden" name="on" value={staff.notifyEmail ? 'no' : 'yes'} />
              <button className="alt small">{staff.notifyEmail ? 'Turn off' : 'Turn on'}</button>
            </form>
          </More>

          <More icon={Users} title={`People (${rows.length})`}>
            <FilterList
              label="Search people"
              empty="No one yet."
              limit={6}
              columns={['Person', 'Next visit', 'Status']}
              items={rows.map(({ person, openAlerts, nextAt }) => ({
                id: person.id,
                search: `${person.name} ${person.phone ?? ''} ${person.email ?? ''}`,
                sort: { Person: person.name, 'Next visit': nextAt?.getTime(), Status: openAlerts ? 'Needs action' : person.status },
                node: (
                  <tr>
                    <td><Link href={`/people/${person.id}`}>{person.name}</Link></td>
                    <td>{nextAt ? fmtWhen(nextAt) : <span className="muted">none</span>}</td>
                    <td>{openAlerts ? <span className="tag hot">Needs action</span> : <StatusTag status={person.status} />}</td>
                  </tr>
                ),
              }))}
            />
            <p><Link href="/people">View all</Link></p>
          </More>
        </div>
      </div>
    </>
  );
}
