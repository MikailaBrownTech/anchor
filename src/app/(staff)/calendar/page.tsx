import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { fmtTime, localHour } from '@/lib/time';
import { PHONE_PLACE } from '@/server/booking';
import { monthGrid, weekOfVisits, type CalendarDay } from '@/server/calendar';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit } from '@/server/staff';
import { cap, PageHead, Panel } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Visit = CalendarDay['visits'][number];
const chipClass = (v: Visit) =>
  `cal-chip ${v.visit.status === 'kept' ? 'kept' : v.visit.status === 'missed' ? 'missed' : v.newEnrollee ? 'newbie' : v.visit.kind === 'contact' ? 'contact' : ''}`;
const star = (v: Visit) => (v.newEnrollee && v.visit.status === 'scheduled' ? '★ ' : '');
const first = (name: string) => name.split(' ')[0];
const what = (v: Visit) => (v.visit.place === PHONE_PLACE ? 'Phone call' : v.visit.type);
const HOURS = Array.from({ length: 11 }, (_, i) => i + 8); // 8 AM to 6 PM

function Legend() {
  return (
    <p className="cal-legend muted">
      <span className="cal-chip">Treatment visit</span> <span className="cal-chip contact">With a case manager</span>{' '}
      <span className="cal-chip kept">Kept</span> <span className="cal-chip missed">Missed</span> <span className="cal-chip newbie">★ New enrollee (joined in the last 2 weeks)</span>
    </p>
  );
}

function Switch({ view, month, week }: { view: 'month' | 'week'; month: string; week: number }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <Link className={`btn small ${view === 'month' ? '' : 'alt'}`} href={`/calendar?month=${month}`}>Month</Link>
      <Link className={`btn small ${view === 'week' ? '' : 'alt'}`} href={`/calendar?view=week&week=${week}`}>Week</Link>
    </span>
  );
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; month?: string; week?: string; day?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const q = await searchParams;
  const view = q.view === 'week' ? 'week' : 'month';
  await audit(ctx, staff, 'view.calendar');

  if (view === 'week') {
    const raw = Number(q.week ?? 0);
    const offset = Number.isInteger(raw) ? Math.max(-26, Math.min(26, raw)) : 0;
    const { days, first: from, last: to } = await weekOfVisits(ctx, staff, offset);
    const total = days.reduce((n, d) => n + d.visits.length, 0);
    const fmt = (k: string, year = false) => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
    return (
      <>
        <PageHead icon={CalendarDays} title="Calendar" sub={`${fmt(from)} to ${fmt(to, true)} · ${total} visit${total === 1 ? '' : 's'} and calls`}>
          <Switch view="week" month={ctx.now().toISOString().slice(0, 7)} week={offset} />
          <Link className="btn alt small" href={`/calendar?view=week&week=${offset - 1}`}><ChevronLeft aria-hidden size={16} /> Earlier</Link>
          {offset !== 0 && <Link className="btn alt small" href="/calendar?view=week">This week</Link>}
          <Link className="btn alt small" href={`/calendar?view=week&week=${offset + 1}`}>Later <ChevronRight aria-hidden size={16} /></Link>
        </PageHead>
        <Legend />
        <div className="card cal-scroll">
          <div className="cal-week">
            <div className="cal-corner" />
            {days.map((d) => (
              <div key={d.key} className={`cal-dayhead ${d.today ? 'today' : ''}`}>{d.label.split(',')[0]}<b>{d.label.split(' ').slice(-1)[0]}</b></div>
            ))}
            {HOURS.map((h) => (
              <div key={h} className="cal-row">
                <div className="cal-hour">{h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}</div>
                {days.map((d) => {
                  const here = d.visits.filter((v) => localHour(v.visit.startsAt) === h);
                  return (
                    <div key={d.key} className={`cal-slot ${d.today ? 'today' : ''}`}>
                      {here.map((v) => (
                        <Link key={v.visit.id} className={chipClass(v)} href={`/people/${v.visit.personId}?tab=visits`} title={`${v.personName}, ${what(v)}${v.newEnrollee ? ', new enrollee' : ''}`}>
                          {star(v)}{fmtTime(v.visit.startsAt)} {first(v.personName)}
                        </Link>
                      ))}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        {days.some((d) => d.visits.some((v) => { const hr = localHour(v.visit.startsAt); return hr < 8 || hr > 18; })) && (
          <p className="muted">Some visits are outside 8 AM to 6 PM. Use the month view to see every one.</p>
        )}
      </>
    );
  }

  const grid = await monthGrid(ctx, staff, q.month);
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(q.day ?? '') ? q.day! : grid.todayKey.slice(0, 7) === grid.key ? grid.todayKey : `${grid.key}-01`;
  const flat = grid.weeks.flat();
  const chosen = flat.find((d) => d.key === selected);
  const total = flat.filter((d) => d.inMonth).reduce((n, d) => n + d.visits.length, 0);
  return (
    <>
      <PageHead icon={CalendarDays} title={grid.title} sub={`${total} visit${total === 1 ? '' : 's'} and calls this month`}>
        <Switch view="month" month={grid.key} week={0} />
        <Link className="btn alt small" href={`/calendar?month=${grid.prev}`}><ChevronLeft aria-hidden size={16} /> Earlier</Link>
        {grid.key !== grid.todayKey.slice(0, 7) && <Link className="btn alt small" href="/calendar">Today</Link>}
        <Link className="btn alt small" href={`/calendar?month=${grid.next}`}>Later <ChevronRight aria-hidden size={16} /></Link>
      </PageHead>
      <Legend />

      <div className="cols main-rail">
      <div className="card cal-scroll">
        <div className="cal-month">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n) => <div key={n} className="cal-dow">{n}</div>)}
          {flat.map((d) => (
            <div key={d.key} className={`cal-cell ${d.inMonth ? '' : 'out'} ${d.today ? 'today' : ''} ${d.key === selected ? 'picked' : ''}`}>
              <Link className="cal-num" href={`/calendar?month=${grid.key}&day=${d.key}`} aria-label={`${d.key}, ${d.visits.length} visits`}>{d.label}</Link>
              {d.visits.slice(0, 3).map((v) => (
                <Link key={v.visit.id} className={chipClass(v)} href={`/people/${v.visit.personId}?tab=visits`} title={`${v.personName}, ${what(v)}`}>
                  {star(v)}{fmtTime(v.visit.startsAt).replace(' ', '').toLowerCase()} {first(v.personName)}
                </Link>
              ))}
              {d.visits.length > 3 && <Link className="cal-more" href={`/calendar?month=${grid.key}&day=${d.key}`}>+{d.visits.length - 3} more</Link>}
            </div>
          ))}
        </div>
      </div>
        <div className="stack">
          {!chosen && <Panel icon={CalendarDays} title="Pick a day"><p className="muted">Choose a date on the calendar to see its visits here.</p></Panel>}
          {chosen && <Panel icon={CalendarDays} title={`${new Date(`${chosen.key}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })} (${chosen.visits.length})`}>
            {chosen.visits.length === 0 && <p className="muted">Nothing booked.</p>}
            <ul className="agenda">
              {chosen.visits.map((v) => (
                <li key={v.visit.id} className={v.newEnrollee && v.visit.status === 'scheduled' ? 'newbie' : undefined}>
                  <time>{fmtTime(v.visit.startsAt)}</time>
                  <Link href={`/people/${v.visit.personId}?tab=visits`}>{v.personName}</Link>
                  <span className="muted">{what(v)}{v.visit.kind === 'contact' ? ' · with a case manager' : v.visit.provider ? ` · ${v.visit.provider}` : ''}</span>
                  {v.newEnrollee && v.visit.status === 'scheduled' && <span className="tag newbie">★ New enrollee</span>}
                  {v.visit.status !== 'scheduled' && <span className={`tag ${v.visit.status === 'kept' ? 'good' : 'hot'}`}>{cap(v.visit.status)}</span>}
                </li>
              ))}
            </ul>
          </Panel>}
        </div>
      </div>
    </>
  );
}
