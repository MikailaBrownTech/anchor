import { BarChart3, BellRing, CalendarCheck, Clock, Download, Info, LogOut, MessageCircleQuestion, MessageSquare, TrendingUp, Users } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { fmtWhen, localDateKey } from '@/lib/time';
import { outcomes, parseRange, PERIODS, periodName, weeklyTrend } from '@/server/outcomes';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { canManage } from '@/server/staff';
import { aiEnabled } from '@/server/ai';
import { PrintButton } from '../../print-button';
import { Patterns } from '../ai-helpers';
import { PageHead, Panel, Stat } from '../ui';
import { WeekBars } from './week-bars';

export const dynamic = 'force-dynamic';

const share = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');

export default async function OutcomesPage({ searchParams }: { searchParams: Promise<{ days?: string; from?: string; to?: string }> }) {
  const staff = await requireStaff();
  if (!canManage(staff)) redirect('/caseload');
  const q = await searchParams;
  const range = parseRange(q.from, q.to);
  const asked = Number(q.days ?? 30);
  const days = range ? 0 : (PERIODS as readonly number[]).includes(asked) ? asked : 30;
  const ctx = getCtx();
  const [o, trend] = await Promise.all([outcomes(ctx, staff, days, range), weeklyTrend(ctx, staff)]);
  const max = Math.max(1, ...o.reasons.map((r) => r.count));
  const badDates = !range && (q.from || q.to);
  const today = localDateKey(ctx.now());
  const exportLink = range ? `/outcomes/export?from=${range.from}&to=${range.to}` : `/outcomes/export?days=${days}`;

  return (
    <>
      <PageHead
        icon={BarChart3}
        title={`Outcomes: ${periodName(days, range).toLowerCase()}`}
        sub={`People who joined in this period. Counts only, no names. Made ${fmtWhen(ctx.now())}.`}
      />
      <section className="card noprint filterbar">
      <div className="noprint row filters">
        <span>
          {PERIODS.map((d) => (
            <Link key={d} className={`pill ${!range && d === days ? 'on' : ''}`} href={`/outcomes?days=${d}`} aria-current={!range && d === days ? 'page' : undefined}>{periodName(d)}</Link>
          ))}
        </span>
        <span className="row">
          <a className="btn alt small" href={exportLink}><Download aria-hidden size={16} /> Download spreadsheet</a>
          <PrintButton label="Print or save as PDF" />
        </span>
      </div>
      <form className="noprint row filters" method="get" action="/outcomes">
        <label>From <input type="date" name="from" defaultValue={range?.from ?? ''} max={today} required /></label>
        <label>To <input type="date" name="to" defaultValue={range?.to ?? ''} max={today} required /></label>
        <button className="alt small">Show these dates</button>
        {badDates && <span role="alert" className="muted">Pick two dates, the first on or before the second, within one year.</span>}
      </form>
      </section>

      <div className="tiles featured">
        <Stat icon={CalendarCheck} label="First treatment visit kept within 7 days" value={share(o.keptWithin7, o.enrolled)} detail={`${o.keptWithin7} of ${o.enrolled} people`} />
        <Stat icon={Users} label="Joined" value={o.enrolled} />
        <Stat icon={MessageSquare} label="Replied within 3 days of joining" value={o.repliedWithin3} detail={share(o.repliedWithin3, o.enrolled)} />
        <Stat icon={MessageSquare} label="Replied at least once" value={o.replied} detail={share(o.replied, o.enrolled)} />
        <Stat icon={MessageCircleQuestion} label="Questions answered, first 7 days" value={share(o.answered, o.asked)} detail={`${o.answered} of ${o.asked} texts`} />
        <Stat icon={BellRing} label="Alerts acted on by due time" value={share(o.alertsOnTime, o.alertsTimed)} detail={`${o.alertsOnTime} of ${o.alertsTimed}; ${o.alertsRaised} raised`} />
        <Stat icon={Clock} label="Typical staffed time to act" value={o.medianStaffedMinutes === null ? '—' : `${o.medianStaffedMinutes} min`} detail="Median, counting open hours only" />
        <Stat icon={LogOut} label="Texted STOP or withdrew" value={o.optedOut} detail={share(o.optedOut, o.enrolled)} />
      </div>

      <Panel icon={TrendingUp} title="The last 12 weeks">
        <div className="cols three">
          <WeekBars title="People joined" unit="joined" weeks={trend.map((w) => ({ start: w.start, value: w.joined }))} />
          <WeekBars title="Treatment visits kept" unit="kept" weeks={trend.map((w) => ({ start: w.start, value: w.kept }))} />
          <WeekBars title="Treatment visits missed" unit="missed" weeks={trend.map((w) => ({ start: w.start, value: w.missed }))} />
        </div>
        <p className="muted">These three are always the last 12 weeks, whatever dates are chosen above.</p>
      </Panel>

      <div className="cols two">
        <Panel icon={BarChart3} title={`Why treatment visits were missed (${o.missedTotal})`}>
          <table className="bars">
            <thead><tr><th>Reason</th><th>Visits</th><th aria-hidden="true" /></tr></thead>
            <tbody>
              {o.reasons.map((r) => (
                <tr key={r.reason} title={`${r.reason}: ${r.count} of ${o.missedTotal} missed visits`}>
                  <th scope="row">{r.reason}</th>
                  <td className="num">{r.count}</td>
                  <td className="track" aria-hidden="true">{r.count > 0 && <div className="fill" style={{ width: `${(r.count / max) * 100}%` }} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {o.missedTotal === 0 && <p className="muted">No missed visits recorded in this period.</p>}
        </Panel>

        <div className="info">
          <h2><Info aria-hidden size={20} /> Read these numbers with care</h2>
          <ul>
            <li>{o.unrecorded} past treatment {o.unrecorded === 1 ? 'visit has' : 'visits have'} no outcome recorded, so kept and missed may be undercounted.</li>
            <li>
              {o.keptBySelfReport} of the {o.keptWithin7} counted as kept rest only on the person&apos;s own reply, not yet checked by staff.
              {' '}{o.missedNoReason} missed {o.missedNoReason === 1 ? 'visit has' : 'visits have'} no reason recorded.
            </li>
            <li>{o.stillInWindow} of {o.enrolled} people are still inside their 7 days and can still keep a first visit.</li>
            <li>
              {o.withReleaseDate} of {o.enrolled} have a release date, so their 7 days start at release. For the others they start on the
              day the person joined. Record release dates before comparing with the partner&apos;s baseline.
            </li>
            <li>This shows change over time against the partner&apos;s baseline. It does not prove the tool caused it.</li>
          </ul>
        </div>
      </div>
    </>
  );
}
