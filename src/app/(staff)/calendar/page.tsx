import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { fmtTime } from '@/lib/time';
import { PHONE_PLACE } from '@/server/booking';
import { weekOfVisits } from '@/server/calendar';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit } from '@/server/staff';
import { cap, PageHead, Panel } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const raw = Number((await searchParams).week ?? 0);
  const offset = Number.isInteger(raw) ? Math.max(-26, Math.min(26, raw)) : 0;
  const { days, first, last } = await weekOfVisits(ctx, staff, offset);
  await audit(ctx, staff, 'view.calendar');
  const total = days.reduce((n, d) => n + d.visits.length, 0);
  const range = `${new Date(`${first}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })} to ${new Date(`${last}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })}`;
  return (
    <>
      <PageHead icon={CalendarDays} title="Calendar" sub={`${range} · ${total} visit${total === 1 ? '' : 's'} and calls`}>
        <Link className="btn alt small" href={`/calendar?week=${offset - 1}`}><ChevronLeft aria-hidden size={16} /> Earlier</Link>
        {offset !== 0 && <Link className="btn alt small" href="/calendar">This week</Link>}
        <Link className="btn alt small" href={`/calendar?week=${offset + 1}`}>Later <ChevronRight aria-hidden size={16} /></Link>
      </PageHead>
      {days.map((d) => (
        <Panel key={d.key} icon={CalendarDays} title={`${d.label}${d.today ? ' (today)' : ''} · ${d.visits.length}`}>
          {d.visits.length === 0 && <p className="muted">Nothing booked.</p>}
          <ul className="todo">
            {d.visits.map(({ visit, personName }) => (
              <li key={visit.id}>
                <b>{fmtTime(visit.startsAt)}</b>
                <Link href={`/people/${visit.personId}?tab=visits`}>{personName}</Link>
                <span className="muted">
                  {visit.place === PHONE_PLACE ? 'Phone call' : visit.type}
                  {visit.kind === 'contact' ? ' · with a case manager' : visit.provider ? ` · ${visit.provider}` : ''}
                </span>
                {visit.status !== 'scheduled' && <span className={`tag ${visit.status === 'kept' ? 'good' : 'hot'}`}>{cap(visit.status)}</span>}
              </li>
            ))}
          </ul>
        </Panel>
      ))}
    </>
  );
}
