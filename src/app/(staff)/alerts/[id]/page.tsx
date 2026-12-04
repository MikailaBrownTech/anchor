import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Bell, CalendarDays, CircleCheck, FileText, History, UserRound } from 'lucide-react';
import { fmtPhone } from '@/lib/phone';
import { fmtWhen } from '@/lib/time';
import { actionsFor } from '@/server/quick-actions';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { alertContext, assignableStaff, audit, canManage, FAILURE_REASONS, getAlert, listAlerts, toLocalInput } from '@/server/staff';
import { aiEnabled } from '@/server/ai';
import { listProviders } from '@/server/providers';
import { likelyNeedsRide } from '@/server/rides';
import { CloseNote, NextSteps, ReplyHelp } from '../../ai-helpers';
import { VisitForm } from '../../visit-form';
import { addVisit, assignAlert, changeDue, claimAlert, closeAlert, markAlertDone, runQuickAction } from '../../actions';
import { FilterList } from '../../filter-list';
import { ALERT_LABEL, AlertIcon, AlertTags, Avatar, cap, Message, ownerText, Panel, PriorityTag, StatusTag, type Flash } from '../../ui';

export const dynamic = 'force-dynamic';

export default async function AlertPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Flash> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const id = Number((await params).id);
  const row = Number.isInteger(id) ? await getAlert(ctx, staff, id) : null;
  if (!row) notFound();
  const { alert, person, ownerName } = row;
  const [queue, context, team] = await Promise.all([
    listAlerts(ctx, staff),
    alertContext(ctx, staff, person.id),
    canManage(staff) ? assignableStaff(ctx, staff) : [],
  ]);
  const providers = await listProviders(ctx, staff);
  const rideLikely = await likelyNeedsRide(ctx, person.id);
  const priority = queue.find((a) => a.alert.id === alert.id)?.priority;
  await audit(ctx, staff, 'view.alert', person.id, `alert ${alert.id}`);
  const mayClose = alert.status !== 'closed' && (alert.ownerId === staff.id || canManage(staff));
  const now = ctx.now();
  // Offered when this person could act: nobody has started, or it is theirs, or they manage the program.
  const quick = alert.status !== 'closed' && (alert.status === 'open' || mayClose) ? actionsFor(alert.kind) : [];
  const next = context?.next;

  // Everything that happened around this alert, oldest first.
  const events = [
    { at: alert.createdAt, title: 'Alert raised', detail: alert.reason },
    ...(alert.claimedAt ? [{ at: alert.claimedAt, title: `Claimed by ${ownerName ?? 'staff'}`, detail: '' }] : []),
    ...(context?.messages ?? []).map((m) => ({
      at: m.at,
      title: m.direction === 'out' ? `${m.channel === 'email' ? 'Email' : 'Text'} (${m.status})` : `${person.name} replied`,
      detail: m.body,
    })),
    ...(alert.closedAt ? [{ at: alert.closedAt, title: 'Closed', detail: alert.action ?? '' }] : []),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  return (
    <>
      <Message {...await searchParams} />
      <div className="cols alertview">
        <div className="queue">
          <Panel icon={Bell} title={`Open alerts (${queue.length})`}>
            <div className="list tall">
              <FilterList
                label="Search name or phone"
                empty="No open alerts."
                filters={[{ id: 'mine', label: 'Mine' }, { id: 'unclaimed', label: 'Not started' }]}
                items={queue.map(({ alert: a, personName, personPhone, priority: p }) => ({
                  id: a.id,
                  search: `${personName} ${personPhone ?? ''} ${ALERT_LABEL[a.kind] ?? a.kind}`,
                  tags: [...(a.ownerId === staff.id ? ['mine'] : []), ...(a.status === 'open' ? ['unclaimed'] : [])],
                  node: (
                    <Link className="item" href={`/alerts/${a.id}`} aria-current={a.id === alert.id ? 'page' : undefined}>
                      <b>{personName}</b>
                      <div>{ALERT_LABEL[a.kind] ?? a.kind}</div>
                      <span className="tags"><PriorityTag priority={p} /><AlertTags alert={a} now={now} /></span>
                      {a.dueAt && <div className="muted">Due {fmtWhen(a.dueAt)}</div>}
                    </Link>
                  ),
                }))}
              />
            </div>
          </Panel>
        </div>

        <div>
          <p><Link href="/caseload">‹ Back to dashboard</Link></p>
          <header className="pagehead">
            <span className="headicon"><AlertIcon kind={alert.kind} size={26} /></span>
            <div className="grow"><h1>{ALERT_LABEL[alert.kind] ?? alert.kind}</h1></div>
            <span className="tags">
              <span className={`tag ${alert.status === 'closed' ? 'good' : ''}`}>{cap(alert.status)}</span>
              {priority && <PriorityTag priority={priority} />}
              <AlertTags alert={alert} now={now} />
            </span>
          </header>

          <Panel icon={UserRound} title="Person" action={<Link className="btn alt small" href={`/people/${person.id}`}>Open record</Link>}>
            <div className="row" style={{ justifyContent: 'flex-start', alignItems: 'flex-start' }}>
              <Avatar name={person.name} large />
              <div className="grow">
                <b><Link href={`/people/${person.id}`}>{person.name}</Link></b> <StatusTag status={person.status} />
                <div>{person.phone ? <a href={`tel:${person.phone}`}>{fmtPhone(person.phone)}</a> : person.email ? <a href={`mailto:${person.email}`}>{person.email}</a> : 'No phone or email'}{person.callsOnly ? ' (calls only)' : ''}{person.sharedPhone ? ' (shared)' : ''}</div>
                <div className="muted">{person.backupContact ? `Backup: ${person.backupContact}` : 'No backup contact'}</div>
              </div>
              <div className="grow">
                <b><CalendarDays aria-hidden size={16} /> Next visit</b>
                {next ? (
                  <div>{fmtWhen(next.startsAt)}<div className="muted">{next.type} · {next.provider}, {next.place}</div></div>
                ) : <div className="muted">None booked.</div>}
              </div>
            </div>
          </Panel>

          <div className="tiles">
            <div className="tile"><div><div className="tile-label">Owner</div><b>{ownerText(alert.status, ownerName)}</b></div></div>
            <div className="tile"><div><div className="tile-label">Follow up by</div><b>{alert.dueAt ? fmtWhen(alert.dueAt) : 'No due time'}</b></div></div>
            <div className="tile"><div><div className="tile-label">Escalation</div><b>{alert.escalated ? 'Escalated' : 'Not escalated'}</b></div></div>
          </div>

          {alert.status !== 'closed' && (
            <Panel icon={FileText} title="Not sure what to do?">
              <NextSteps alertId={alert.id} enabled={aiEnabled()} />
              {alert.kind !== 'delete_request' && aiEnabled() && <ReplyHelp alertId={alert.id} enabled />}
            </Panel>
          )}

          <Panel icon={FileText} title="Request details">
            <p>{alert.reason}</p>
            <p className="muted">Raised {fmtWhen(alert.createdAt)}{alert.afterHours ? ' · Arrived after hours' : ''}</p>
          </Panel>

          <Panel icon={History} title="Activity and latest messages">
            <ul className="timeline">
              {events.map((e, i) => (
                <li key={i}>
                  <b>{e.title}</b> <span className="muted">· {fmtWhen(e.at)}</span>
                  {e.detail && <div className="muted" style={{ overflowWrap: 'anywhere' }}>{e.detail}</div>}
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <section className="card accent">
          <div className="panelhead"><h2><CircleCheck aria-hidden size={20} /> {alert.status === 'closed' ? 'Resolved' : 'Resolve this alert'}</h2></div>
          {alert.status !== 'closed' && alert.action && <p><b>Last step:</b> {alert.action}</p>}
          {quick.length > 0 && (
            <form action={runQuickAction}>
              <input type="hidden" name="alertId" value={alert.id} />
              <h3>One tap</h3>
              {alert.kind === 'ride' && (
                <details>
                  <summary>Add pickup details (optional)</summary>
                  <p className="muted">Saved for staff only. They are never put in a text.</p>
                  <label>Pickup place<input name="pickupPlace" maxLength={200} /></label>
                  <label>Pickup time (Cleveland)<input type="datetime-local" name="pickupAt" /></label>
                  <label>Note (no clinical details)<input name="rideNote" maxLength={200} /></label>
                </details>
              )}
              {quick.map((q) => (
                <p key={q.key}>
                  <button className="wide alt" name="quick" value={q.key}>{q.label}{q.texts ? ' (messages them)' : ''}</button>
                </p>
              ))}
              {quick.some((q) => q.key === 'no_answer') && <p className="muted">&quot;No answer&quot; keeps the alert open.</p>}
            </form>
          )}
          {alert.status === 'open' && (
            <form action={claimAlert}>
              <input type="hidden" name="alertId" value={alert.id} />
              <p className="muted">
                {alert.ownerId === staff.id ? 'This one is assigned to you. Start it so others know.'
                  : ownerName ? `Assigned to ${ownerName}, who has not started. You can take it over.` : 'Claim it so others know you are on it.'}
              </p>
              <button className="wide">I am on it</button>
            </form>
          )}
          {alert.kind === 'missed' && alert.status !== 'closed' && (
            <p><Link className="btn alt wide" href={`/people/${person.id}?tab=visits`}>Record the visit outcome</Link></p>
          )}
          {alert.kind === 'delete_request' && alert.status !== 'closed' && canManage(staff) && (
            <p><Link className="btn alt wide" href={`/privacy?id=${person.id}`}>Go to data removal</Link></p>
          )}
          {mayClose && (
            <form action={closeAlert}>
              <input type="hidden" name="alertId" value={alert.id} />
              <CloseNote alertId={alert.id} enabled={aiEnabled()} />
              <label>
                Reason a visit was missed, if it was
                <select name="failureReason" defaultValue="">
                  <option value="">Not a missed visit</option>
                  {FAILURE_REASONS.map((r) => <option key={r}>{r}</option>)}
                </select>
              </label>
              <p><button className="wide">Save and close</button></p>
            </form>
          )}
          {mayClose && (
            <form action={markAlertDone}>
              <input type="hidden" name="alertId" value={alert.id} />
              <p><button className="alt wide">Mark done (no note)</button></p>
            </form>
          )}
          {alert.status !== 'closed' && (mayClose || alert.status === 'open') && (
            <form action={changeDue}>
              <input type="hidden" name="alertId" value={alert.id} />
              <label>Follow up by<input type="datetime-local" name="when" required /></label>
              <p className="muted">Cleveland time. The alert stays open.</p>
              <p><button className="alt wide">Change follow-up time</button></p>
            </form>
          )}
          {alert.status !== 'closed' && person.status !== 'stopped' && (mayClose || alert.status === 'open') && (
            <details>
              <summary><b>Book a visit for {person.name.split(' ')[0]}</b></summary>
              <VisitForm
                action={addVisit}
                rideLikely={rideLikely}
                providers={providers}
                last={next ? { provider: next.provider, type: next.type, place: next.place, phone: next.providerPhone, time: toLocalInput(next.startsAt).slice(11, 16) } : null}
                hidden={<><input type="hidden" name="personId" value={person.id} /><input type="hidden" name="back" value={`/alerts/${alert.id}`} /></>}
              />
            </details>
          )}
          {alert.status === 'claimed' && !mayClose && <p>{ownerName} is working on this.</p>}
          {canManage(staff) && alert.status !== 'closed' && (
            <form action={assignAlert}>
              <input type="hidden" name="alertId" value={alert.id} />
              <label>
                Assigned to
                <select name="ownerId" defaultValue={alert.ownerId ?? ''} key={alert.ownerId ?? 0}>
                  <option value="">Nobody</option>
                  {team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              <p><button className="alt wide">Reassign</button></p>
            </form>
          )}
          {alert.status === 'closed' && (
            <p>Closed {alert.closedAt ? fmtWhen(alert.closedAt) : ''}: {alert.action}{alert.failureReason ? ` (${alert.failureReason})` : ''}</p>
          )}
        </section>
      </div>
    </>
  );
}
