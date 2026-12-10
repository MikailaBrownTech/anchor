import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Archive, Bell, CalendarDays, ChevronRight, ClipboardList, Clock, FileText, Home, Mail, MessageSquare, Phone, Printer, RotateCcw, Settings, ShieldCheck, StickyNote, TriangleAlert, Workflow, Trash2, UserCheck, UserRound,
} from 'lucide-react';
import { fmtPhone } from '@/lib/phone';
import { fmtDate, fmtWhen } from '@/lib/time';
import { makePlanToken } from '@/server/plan-token';
import { emailIsLive, getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { assignableStaff, canManage, FAILURE_REASONS, personRecord, staffNames, toLocalInput } from '@/server/staff';
import { aiEnabled } from '@/server/ai';
import { listProviders } from '@/server/providers';
import { RIDE_KINDS, ridesForPerson, type RideKind } from '@/server/rides';
import { BARRIERS, BARRIER_KINDS, BARRIER_STATUSES, isActive, listBarriers } from '@/server/barriers';
import { REFERRAL_STATUSES, referralsForPerson, type ReferralStatus } from '@/server/referrals';
import { CaseManagerSuggest, CloseCaseForm, Handoff, NoteComposer, PersonSummary, ProviderSuggest } from '../../ai-helpers';
import { listNotes } from '@/server/notes';
import { CLOSE_NOTE_MAX, CLOSE_NOTE_MIN, CLOSE_REASONS } from '@/server/close-case';
import { VisitForm } from '../../visit-form';
import { addReferralEntry, addVisit, changePerson, reopenCaseAction, changeReferral, removeNoteEntry, saveBarrier, setCaseManager, startNow, changeVisit, removeData, requestDeletion } from '../../actions';
import { ALERT_LABEL, AlertIcon, Avatar, cap, Message, Panel, StatusTag, type Flash } from '../../ui';

export const dynamic = 'force-dynamic';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Home },
  { id: 'visits', label: 'Visits', icon: CalendarDays },
  { id: 'barriers', label: 'Barriers', icon: TriangleAlert },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'texts', label: 'Messages', icon: MessageSquare },
  { id: 'privacy', label: 'Consent & privacy', icon: ShieldCheck },
  { id: 'settings', label: 'Settings', icon: Settings },
];

type Search = Flash & { tab?: string };

export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const id = Number((await params).id);
  const record = Number.isInteger(id) ? await personRecord(ctx, staff, id) : null;
  if (!record) notFound();
  const { person, appointments, messages, alerts, consents } = record;
  const providers = await listProviders(ctx, staff);
  const personRides = await ridesForPerson(ctx, staff, person.id);
  const [barriers, referrals] = await Promise.all([listBarriers(ctx, staff, person.id), referralsForPerson(ctx, staff, person.id)]);
  const openBarriers = barriers.filter((b) => isActive(b.barrier.status)).length;
  const staffList = await assignableStaff(ctx, staff);
  const names = await staffNames(ctx, staff);
  const assignable = canManage(staff) ? await assignableStaff(ctx, staff) : [];
  const caseManager = person.caseManagerId ? names.get(person.caseManagerId) ?? null : null;
  const done = appointments.filter((a) => a.status !== 'cancelled' && a.kind === 'treatment').sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0];
  const lastVisit = done ? { provider: done.provider, type: done.type, place: done.place, phone: done.providerPhone, time: toLocalInput(done.startsAt).slice(11, 16) } : null;
  const q = await searchParams;
  const closed = person.status === 'closed';
  const stopped = person.status === 'stopped' || closed; // either way: no texts, no changes, no new visits
  const tabs = TABS.filter((t) => !(stopped && t.id === 'settings'));
  const tab = tabs.some((t) => t.id === q.tab) ? q.tab! : 'overview';
  const notes = tab === 'notes' ? await listNotes(ctx, staff, person.id) : [];
  const here = (to: string) => `/people/${person.id}${to === 'overview' ? '' : `?tab=${to}`}`;
  const planPath = `/p/${makePlanToken(ctx, person.id)}`;
  // Each form says which tab it is on, so the page comes back to it afterwards.
  const hidden = (
    <>
      <input type="hidden" name="personId" value={person.id} />
      <input type="hidden" name="tab" value={tab} />
    </>
  );
  const phone = person.phone ? fmtPhone(person.phone) : null;
  const cutoff = ctx.now().getTime() - 3 * 3_600_000;
  const upcoming = appointments.filter((a) => a.status === 'scheduled' && a.startsAt.getTime() > cutoff);
  const next = upcoming[0];

  const thread = (list: typeof messages) => (
    <>
      {list.map((m) => (
        <div key={m.id} className={`sms ${m.direction}`}>
          {m.body}
          <div className="muted">
            {m.direction === 'out' ? `Anchor, ${m.status === 'practice' ? 'practice, not sent' : m.status}` : person.name}
            {m.channel === 'email' ? ' · by email' : ''} · {fmtWhen(m.at)}
          </div>
        </div>
      ))}
      {list.length === 0 && <p className="muted">No messages yet.</p>}
    </>
  );

  return (
    <>
      <Message {...q} />
      <nav className="crumbs" aria-label="Breadcrumb"><Link href="/people">People</Link><ChevronRight aria-hidden size={14} /><span>{person.name}</span></nav>
      <section className="profile">
        <Avatar name={person.name} large />
        <div className="grow">
          <div className="profile-title">
            <h1>{person.name}</h1>
            <StatusTag status={person.status} />
            {person.sharedPhone && <span className="tag">Shared phone</span>}
            {person.callsOnly && <span className="tag warn">Calls only</span>}
          </div>
          <ul className="profile-meta">
            <li>{phone ? <><Phone aria-hidden size={15} /> {phone}</> : person.email ? <><Mail aria-hidden size={15} /> {person.email}</> : <><Phone aria-hidden size={15} /> No phone or email: use the printed plan</>}</li>
            <li><UserCheck aria-hidden size={15} /> Case manager: <b>{caseManager ?? 'not assigned'}</b></li>
            <li><CalendarDays aria-hidden size={15} /> Next visit: <b>{next ? fmtWhen(next.startsAt) : 'none booked'}</b></li>
            <li><Clock aria-hidden size={15} /> Joined: <b>{person.activatedAt ? fmtDate(person.activatedAt) : 'not yet'}</b></li>
            {person.releasedOn && <li><Clock aria-hidden size={15} /> Release: <b>{fmtDate(person.releasedOn)}</b></li>}
            {openBarriers > 0 && <li><TriangleAlert aria-hidden size={15} /> <Link href={here('barriers')}><b>{openBarriers} open barrier{openBarriers === 1 ? '' : 's'}</b></Link></li>}
            {person.backupContact && <li><UserRound aria-hidden size={15} /> Backup: <b>{person.backupContact}</b></li>}
          </ul>
        </div>
        {!stopped && (
          <div className="actions">
            <Link className="btn alt" href={here('visits')}><CalendarDays aria-hidden size={18} /> Book a visit</Link>
            <a className="btn alt" href={`${planPath}/print`} target="_blank" rel="noreferrer"><Printer aria-hidden size={18} /> Printed plan</a>
          </div>
        )}
      </section>

      {person.releaseHold && (
        <div className="info" role="status">
          <b>Not texted yet.</b> Added before release. Nothing is sent until {person.releasedOn ? fmtDate(person.releasedOn) : 'the release date'}, then their first messages go out.
          <form action={startNow} className="row" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
            {hidden}
            <button className="alt small">They are out now: start texts</button>
          </form>
        </div>
      )}

      {closed && (
        <div className="info closed-case" role="status">
          <p><b>Case closed</b>{person.closedAt ? ` on ${fmtDate(person.closedAt)}` : ''}{person.closedById && names.get(person.closedById) ? ` by ${names.get(person.closedById)}` : ''}.
            {person.closeReason ? <> Reason: <b>{person.closeReason}</b>.</> : null}</p>
          {person.closeNote && <p className="close-note">{person.closeNote}</p>}
          <p className="muted">No texts or emails go out, and they are off every working list. If they text in, an alert lets you know.</p>
          <form action={reopenCaseAction} className="row" style={{ justifyContent: 'flex-start' }}>
            {hidden}
            <button className="alt small"><RotateCcw aria-hidden size={16} /> Reopen the case</button>
          </form>
        </div>
      )}

      {alerts.length > 0 && (
        <div className="banner hot" role="status">
          <Bell aria-hidden size={20} />
          <b>{alerts.length} open alert{alerts.length === 1 ? '' : 's'}</b>
          {alerts.map((a) => (
            <Link key={a.id} className="btn danger small" href={`/alerts/${a.id}`}>
              <AlertIcon kind={a.kind} size={16} /> {ALERT_LABEL[a.kind] ?? a.kind}
            </Link>
          ))}
        </div>
      )}

      <nav className="tabs" aria-label="Record sections">
        {tabs.map((t) => (
          <Link key={t.id} href={here(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
            <t.icon aria-hidden size={18} /> {t.label}
          </Link>
        ))}
      </nav>

      {tab === 'overview' && (
        <div className="cols main-rail">
          <div className="stack">
            <section className="card accent">
              <div className="panelhead"><h2><ClipboardList aria-hidden size={20} /> Next step</h2></div>
              <p>
                {stopped ? 'Texts have stopped. No next step is planned.'
                  : next ? `${next.type} on ${fmtWhen(next.startsAt)}.${next.confirmed ? '' : ' Not yet confirmed with the provider.'}`
                    : 'Nothing is booked.'}
              </p>
              {!stopped && (
                <div className="actions">
                  <Link className="btn" href={here('visits')}>{next ? 'See visit' : 'Add a visit'}</Link>
                  {person.phone && <a className="btn alt" href={`tel:${person.phone}`}><Phone aria-hidden size={18} /> Call</a>}
                </div>
              )}
            </section>
            <Panel icon={UserRound} title="Summary">
              <PersonSummary personId={person.id} enabled={aiEnabled()} />
              {aiEnabled() && <Handoff personId={person.id} enabled />}
            </Panel>
            <Panel icon={CalendarDays} title="Upcoming visits" action={<Link href={here('visits')}>All visits</Link>}>
              {upcoming.length === 0 && <p className="muted">None.</p>}
              {upcoming.slice(0, 3).map((a) => (
                <p key={a.id}>
                  <b>{fmtWhen(a.startsAt)}</b> <span className={`tag ${a.confirmed ? 'good' : 'warn'}`}>{a.confirmed ? 'Confirmed' : 'Unconfirmed'}</span>
                  <br />{a.type}<br /><span className="muted">{a.provider}, {a.place}</span>
                </p>
              ))}
            </Panel>
            <Panel icon={MessageSquare} title="Recent messages" action={<Link href={here('texts')}>View all</Link>}>
              {thread(messages.slice(-3))}
            </Panel>
          </div>
          <div className="stack">
            <Panel icon={UserRound} title="At a glance">
              <dl className="facts">
                <div><dt>Status</dt><dd><StatusTag status={person.status} /></dd></div>
                <div><dt>Case manager</dt><dd>{caseManager ?? <span className="muted">Not assigned</span>}</dd></div>
                <div><dt>Joined</dt><dd>{person.activatedAt ? fmtDate(person.activatedAt) : 'Not yet'}</dd></div>
                <div><dt>Release date</dt><dd>{person.releasedOn ? fmtDate(person.releasedOn) : 'Not recorded'}</dd></div>
                <div><dt>Phone</dt><dd>{phone ?? 'No phone'}</dd></div>
                {person.email && <div><dt>Email</dt><dd>{person.email}</dd></div>}
                <div><dt>Backup</dt><dd>{person.backupContact ?? 'None'}</dd></div>
                <div><dt>Notes</dt><dd>{person.notes || 'None'}</dd></div>
              </dl>
              {!stopped && <p><Link className="btn alt small" href={here('settings')}>Edit details</Link></p>}
            </Panel>
            {!stopped && (
              <Panel icon={FileText} title="Plan">
                <p className="actions">
                  <a className="btn alt" href={planPath} target="_blank" rel="noreferrer">Open the plan page</a>
                  <a className="btn alt" href={`${planPath}/print`} target="_blank" rel="noreferrer">Printed plan</a>
                </p>
                <details>
                  <summary>Helper link (for a family member or helper the person chooses)</summary>
                  <p className="muted">Anyone with this link can see the plan, with no sign-in. It expires in 14 days. Share it only if the person asks.</p>
                  <code style={{ wordBreak: 'break-all' }}>{`${ctx.baseUrl}${planPath}`}</code>
                </details>
              </Panel>
            )}
            <Panel icon={ShieldCheck} title="Consent & privacy" action={<Link href={here('privacy')}>History</Link>}>
              {consents.length === 0 ? <p className="muted">No consent recorded yet.</p> : (
                <p>
                  <span className={`tag ${consents.at(-1)!.kind === 'grant' ? 'good' : 'warn'}`}>
                    {consents.at(-1)!.kind === 'grant' ? 'Agreed to join' : 'Withdrew'}
                  </span>{' '}
                  <span className="muted">{fmtDate(consents.at(-1)!.at)}</span>
                </p>
              )}
              <p className="muted">
                {person.anonymizedAt ? 'Personal data was removed.'
                  : person.deletionRequestedAt ? 'Asked to have their data removed.' : 'No data removal request.'}
              </p>
            </Panel>
          </div>
        </div>
      )}

      {tab === 'visits' && (
        <div className="cols main-rail">
          <div>
            {appointments.length === 0 && <p className="card muted">No visits yet.</p>}
            {appointments.map((a) => (
              <div key={a.id} className="card">
                <div className="panelhead">
                  <b>{fmtWhen(a.startsAt)} · {a.type}</b>
                  <span className="tags">
                    <span className={`tag ${a.confirmed ? 'good' : 'warn'}`}>{a.confirmed ? 'Confirmed' : 'Unconfirmed'}</span>
                    <span className={`tag ${a.status === 'kept' ? 'good' : a.status === 'missed' ? 'hot' : ''}`}>{cap(a.status)}</span>
                    {a.kind === 'contact' && <span className="tag">Case manager time</span>}
                    {a.missedReason && <span className="tag hot">{a.missedReason}</span>}
                    {(() => {
                      const mine = personRides.filter((r) => r.appointmentId === a.id && r.status !== 'cancelled');
                      if (mine.length) return <span className="tag good">{mine.some((r) => r.kind === 'bus_pass') && !mine.some((r) => r.kind === 'ride') ? 'Bus pass arranged' : 'Ride arranged'}</span>;
                      return a.rideNeeded && a.status === 'scheduled' ? <span className="tag warn">Needs a ride</span> : null;
                    })()}
                    {a.selfReported && <span className="tag warn">Self-reported</span>}
                  </span>
                </div>
                <div className="muted">{a.provider}, {a.place}</div>
                {personRides.filter((r) => r.appointmentId === a.id && r.status !== 'cancelled' && (r.pickupPlace || r.pickupAt || r.note)).map((r) => (
                  <div key={r.id} className="muted">
                    {RIDE_KINDS[r.kind as RideKind] ?? 'Ride'}: {r.pickupPlace ? `pickup at ${r.pickupPlace}` : 'pickup place not recorded'}
                    {r.pickupAt ? `, ${fmtWhen(r.pickupAt)}` : ''}{r.note ? ` · ${r.note}` : ''}
                  </div>
                ))}
                {a.selfReported && (
                  <form action={changeVisit} className="row">
                    {hidden}<input type="hidden" name="visitId" value={a.id} />
                    <span className="muted">From the person&apos;s own reply. Confirm or correct it:</span>
                    <button name="op" value="kept" className="small">They came</button>
                    <select name="reason" defaultValue={FAILURE_REASONS[0]} aria-label="Reason missed">
                      {FAILURE_REASONS.map((r) => <option key={r}>{r}</option>)}
                    </select>
                    <button name="op" value="missed" className="alt small">Missed, for this reason</button>
                  </form>
                )}
                {a.status === 'scheduled' && !stopped && (
                  <>
                    <details>
                      <summary>Change or cancel</summary>
                      <form action={changeVisit}>
                        {hidden}<input type="hidden" name="visitId" value={a.id} />
                        <label>Date and time<input type="datetime-local" name="when" defaultValue={toLocalInput(a.startsAt)} required /></label>
                        <label>Provider<input name="provider" defaultValue={a.provider} required /></label>
                        <label>Place<input name="place" defaultValue={a.place} required /></label>
                        <label>Type<input name="type" defaultValue={a.type} /></label>
                        <label>Provider phone<input name="providerPhone" defaultValue={a.providerPhone ?? ''} /></label>
                        <label className="check"><input type="checkbox" name="confirmed" defaultChecked={a.confirmed} /> Confirmed with the provider</label>
                        <label className="check"><input type="checkbox" name="rideNeeded" defaultChecked={a.rideNeeded} /> Needs a ride</label>
                        <p className="actions">
                          <button name="op" value="save">Save (texts the person if time or place changed)</button>
                          <button name="op" value="cancel" className="danger" formNoValidate>Cancel visit and text the person</button>
                        </p>
                      </form>
                    </details>
                    {a.startsAt.getTime() <= ctx.now().getTime() && (
                      <form action={changeVisit} className="row">
                        {hidden}<input type="hidden" name="visitId" value={a.id} />
                        <button name="op" value="kept">They came</button>
                        <select name="reason" defaultValue={FAILURE_REASONS[0]} aria-label="Reason missed">
                          {FAILURE_REASONS.map((r) => <option key={r}>{r}</option>)}
                        </select>
                        <button name="op" value="missed" className="alt">Missed, for this reason</button>
                      </form>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
          <Panel icon={Workflow} title={`Referrals (${referrals.length})`}>
            {referrals.length === 0 && <p className="muted">No referrals yet. Booking a treatment visit starts one for you, or add one below.</p>}
            <ul className="todo">
              {referrals.map((r) => (
                <li key={r.id} style={{ alignItems: 'flex-start' }}>
                  <div className="grow">
                    <b>{r.providerName}</b>{' '}
                    <span className={`tag ${r.status === 'engaged' || r.status === 'intake_attended' ? 'good' : r.status === 'declined' || r.status === 'lost' ? 'hot' : r.status === 'waitlisted' ? 'warn' : ''}`}>{REFERRAL_STATUSES[r.status as ReferralStatus]}</span>
                    {r.note && <div className="muted">{r.note}</div>}
                    <div className="muted">Since {fmtWhen(r.statusChangedAt)}</div>
                  </div>
                  <form action={changeReferral} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    {hidden}<input type="hidden" name="referralId" value={r.id} />
                    <select name="status" defaultValue={r.status} aria-label="Status">
                      {(Object.keys(REFERRAL_STATUSES) as ReferralStatus[]).map((k) => <option key={k} value={k}>{REFERRAL_STATUSES[k]}</option>)}
                    </select>
                    <button className="alt small">Save</button>
                  </form>
                </li>
              ))}
            </ul>
            {!stopped && (
              <details>
                <summary>Refer to a provider</summary>
                <form action={addReferralEntry}>
                  {hidden}
                  <label>Provider
                    <select name="providerId" defaultValue="">
                      <option value="">Pick a saved provider…</option>
                      {providers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.openings === 0 ? ' (full)' : ''}</option>)}
                    </select>
                  </label>
                  <label>Or type a provider that is not saved<input name="providerName" maxLength={120} /></label>
                  <label>Note (no clinical details)<input name="note" maxLength={200} /></label>
                  <p><button>Add referral</button></p>
                </form>
              </details>
            )}
          </Panel>
          {!stopped && (
            <Panel icon={CalendarDays} title="Add a visit">
              {aiEnabled() && <ProviderSuggest personId={person.id} enabled />}
              <VisitForm action={addVisit} providers={providers} last={lastVisit} hidden={hidden} rideLikely={appointments.some((v) => v.status === 'missed' && v.missedReason === 'no ride')} />
            </Panel>
          )}
        </div>
      )}

      {tab === 'barriers' && (
        <Panel icon={TriangleAlert} title="What could get in the way of the first visit">
          <p className="muted">Check each one with the person. A visit missed for lack of a ride, ID or a way to reach them opens the matching one for you.</p>
          {BARRIER_KINDS.map((kind) => {
            const row = barriers.find((b) => b.barrier.kind === kind);
            return (
              <form key={kind} action={saveBarrier} className="card" style={{ margin: '0 0 10px' }}>
                {hidden}<input type="hidden" name="kind" value={kind} />
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <b>{BARRIERS[kind].label}</b>
                  {row ? <span className={`tag ${row.barrier.status === 'resolved' ? 'good' : row.barrier.status === 'not_needed' ? '' : 'warn'}`}>{BARRIER_STATUSES[row.barrier.status as keyof typeof BARRIER_STATUSES]}</span> : <span className="tag">Not checked</span>}
                </div>
                <p className="muted">{BARRIERS[kind].hint}</p>
                <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
                  <label>Status
                    <select name="status" defaultValue={row?.barrier.status ?? 'open'}>
                      {(Object.keys(BARRIER_STATUSES) as (keyof typeof BARRIER_STATUSES)[]).map((k) => <option key={k} value={k}>{BARRIER_STATUSES[k]}</option>)}
                    </select>
                  </label>
                  <label className="grow">Note (no clinical details)<input name="note" maxLength={200} defaultValue={row?.barrier.note ?? ''} /></label>
                  <label>Who is working on it
                    <select name="ownerId" defaultValue={row?.barrier.ownerId ?? ''}>
                      <option value="">Nobody yet</option>
                      {staffList.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>
                  <button className="alt small">Save</button>
                </div>
              </form>
            );
          })}
        </Panel>
      )}

      {tab === 'notes' && (
        <div className="cols two">
          <Panel icon={StickyNote} title="Add a note">
            <NoteComposer personId={person.id} tab={tab} enabled={aiEnabled()} />
          </Panel>
          <Panel icon={StickyNote} title={`Notes (${notes.length})`}>
            {notes.length === 0 && <p className="muted">No notes yet. Notes are dated and signed, and stay with this person&apos;s record. Keep them to what happened and what is next, with no clinical details.</p>}
            <ul className="timeline">
              {notes.map(({ note, authorName }) => (
                <li key={note.id}>
                  <b>{authorName ?? (note.source === 'self' ? 'Their text answer' : 'Staff')}</b> <span className="muted">· {fmtWhen(note.createdAt)}</span>
                  {note.source === 'ai' && <> <span className="tag">AI-assisted</span></>}
                  <div style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{note.body}</div>
                  {(note.authorId === staff.id || canManage(staff)) && (
                    <form action={removeNoteEntry} className="row" style={{ justifyContent: 'flex-start' }}>
                      {hidden}<input type="hidden" name="noteId" value={note.id} />
                      <button className="alt small">Remove</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      )}

      {tab === 'texts' && (
        <Panel icon={MessageSquare} title="Messages">
          {person.email && !emailIsLive() && <p className="info">Email is in practice mode: messages are recorded here but not sent.</p>}
          {thread(messages)}
        </Panel>
      )}

      {tab === 'privacy' && (
        <div className="cols two">
          <Panel icon={ShieldCheck} title="Consent history">
            {consents.length > 0 ? (
              <ul className="timeline">
                {consents.map((c) => (
                  <li key={c.id}>
                    <b>{c.kind === 'grant' ? 'Agreed to join' : 'Withdrew'}</b> · {fmtWhen(c.at)}
                    <div className="muted">Recorded by {c.recordedBy} · wording {c.wordingVersion}</div>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">No consent recorded yet.</p>}
          </Panel>

          <Panel icon={Trash2} title="Data removal">
            {person.anonymizedAt ? (
              <p>Personal data was removed {fmtWhen(person.anonymizedAt)}. Only counts remain.</p>
            ) : (
              <>
                {person.deletionRequestedAt ? (
                  <p className="err"><b>Asked to remove their data</b> {fmtWhen(person.deletionRequestedAt)}. Remove it within 30 days.</p>
                ) : (
                  <details>
                    <summary>Record a request to remove their data</summary>
                    <p className="muted">Stops all texts now and cancels upcoming visits. A program manager then removes the data.</p>
                    <form action={requestDeletion}>{hidden}<button className="danger">They asked for removal</button></form>
                  </details>
                )}
                {canManage(staff) && (
                  <>
                    <p><a href={`/people/${person.id}/export`}>Download a copy of their data</a></p>
                    <details>
                      <summary>Remove personal data now</summary>
                      <form action={removeData}>
                        {hidden}
                        <p className="muted">Removes name, number, texts, notes, visit places and release date. Counts stay. This cannot be undone.</p>
                        <label className="check"><input type="checkbox" name="sure" /> I understand this cannot be undone</label>
                        <p><button className="danger">Remove personal data</button></p>
                      </form>
                    </details>
                  </>
                )}
              </>
            )}
          </Panel>
        </div>
      )}

      {tab === 'settings' && !stopped && (
        <div className="cols two">
          <Panel icon={UserRound} title="Case manager">
            {canManage(staff) && aiEnabled() && <CaseManagerSuggest personId={person.id} enabled tab={tab} />}
            {canManage(staff) ? (
              <form action={setCaseManager}>
                {hidden}
                <label>Responsible for this person
                  <select name="caseManagerId" defaultValue={person.caseManagerId ?? ''} key={person.caseManagerId ?? 0}>
                    <option value="">Nobody</option>
                    {[...new Map([...assignable.map((m) => [m.id, m.name] as const), ...(person.caseManagerId && caseManager ? [[person.caseManagerId, caseManager] as const] : [])]).entries()].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
                <p className="muted">New alerts for this person go to them. Their open, unstarted alerts move too.</p>
                <p><button className="alt">Save</button></p>
              </form>
            ) : <p>{caseManager ?? 'Not assigned yet.'}</p>}
          </Panel>
          <Panel icon={UserRound} title="Details">
            <form action={changePerson}>
              {hidden}<input type="hidden" name="type" value="details" />
              <label>Name or initials<input name="name" defaultValue={person.name} required /></label>
              <label>Notes (no clinical details)<textarea name="notes" rows={3} maxLength={1000} defaultValue={person.notes} /></label>
              <label>Backup contact<input name="backupContact" defaultValue={person.backupContact ?? ''} /></label>
              <label>Release date<input type="date" name="releasedOn" defaultValue={person.releasedOn ?? ''} /></label>
              <label className="check"><input type="checkbox" name="sharedPhone" defaultChecked={person.sharedPhone} /> Shared phone</label>
              <label className="check"><input type="checkbox" name="callsOnly" defaultChecked={person.callsOnly} /> Calls only, no texts</label>
              <p><button>Save details</button></p>
            </form>
          </Panel>
          <div>
            <Panel icon={Phone} title="Phone number">
              <form action={changePerson}>
                {hidden}<input type="hidden" name="type" value="phone" />
                <label>New phone number<input name="phone" inputMode="tel" required /></label>
                <p><button>{person.phone ? 'Change number' : 'Add number'} and send a test text</button></p>
              </form>
            </Panel>
            {!person.phone && (
              <Panel icon={Mail} title="Email">
                {person.email && person.status === 'pending' && (
                  <form action={changePerson}>
                    {hidden}
                    <p className="muted">Waiting for them to press Join in the email.</p>
                    <p><button name="type" value="invite" className="alt">Send the join email again</button></p>
                  </form>
                )}
                <form action={changePerson}>
                  {hidden}<input type="hidden" name="type" value="email" />
                  <label>New email address<input name="email" type="email" required maxLength={254} /></label>
                  <p><button>{person.email ? 'Change email' : 'Add email'} and ask them to join</button></p>
                </form>
              </Panel>
            )}
            <Panel icon={Bell} title="Status">
              <div className="actions">
                {(person.status === 'active' || person.status === 'unreachable') && (
                  <form action={changePerson}>{hidden}<button name="type" value="pause" className="alt">Pause (jail or hospital)</button></form>
                )}
                {(person.status === 'paused' || person.status === 'unreachable') && (
                  <form action={changePerson}>{hidden}<button name="type" value="resume">Resume texts</button></form>
                )}
              </div>
              <details>
                <summary>Record withdrawal</summary>
                <p className="muted">Stops all texts now. Only the person can rejoin, by texting START.</p>
                <form action={changePerson}>{hidden}<button name="type" value="withdraw" className="danger">Yes, they withdrew</button></form>
              </details>
            </Panel>
            <Panel icon={Archive} title="Close the case" id="close">
              <CloseCaseForm personId={person.id} reasons={CLOSE_REASONS} min={CLOSE_NOTE_MIN} max={CLOSE_NOTE_MAX} enabled={aiEnabled()} />
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
