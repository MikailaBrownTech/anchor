import { BarChart3, BellRing, CalendarCheck, Clock, Info, LogOut, MessageCircleQuestion, MessageSquare, Users } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { fmtWhen } from '@/lib/time';
import { outcomes, PERIODS } from '@/server/outcomes';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { canManage } from '@/server/staff';
import { PrintButton } from '../../print-button';
import { PageHead, Panel, Stat } from '../ui';

export const dynamic = 'force-dynamic';

const share = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');
const periodName = (d: number) => (d ? `Last ${d} days` : 'All time');

export default async function OutcomesPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const staff = await requireStaff();
  if (!canManage(staff)) redirect('/caseload');
  const asked = Number((await searchParams).days ?? 30);
  const days = (PERIODS as readonly number[]).includes(asked) ? asked : 30;
  const ctx = getCtx();
  const o = await outcomes(ctx, staff, days);
  const max = Math.max(1, ...o.reasons.map((r) => r.count));

  return (
    <>
      <PageHead
        icon={BarChart3}
        title={`Outcomes: ${periodName(days).toLowerCase()}`}
        sub={`People who joined in this period. Counts only, no names. Made ${fmtWhen(ctx.now())}.`}
      />
      <div className="noprint row filters">
        <span>
          {PERIODS.map((d) => (
            <Link key={d} className={`pill ${d === days ? 'on' : ''}`} href={`/outcomes?days=${d}`} aria-current={d === days ? 'page' : undefined}>{periodName(d)}</Link>
          ))}
        </span>
        <PrintButton label="Print or save as PDF" />
      </div>

      <div className="tiles featured">
        <Stat icon={CalendarCheck} label="First treatment visit kept within 7 days" value={share(o.keptWithin7, o.enrolled)} detail={`${o.keptWithin7} of ${o.enrolled} people`} />
        <Stat icon={Users} label="Joined" value={o.enrolled} />
        <Stat icon={MessageSquare} label="Replied at least once" value={o.replied} detail={share(o.replied, o.enrolled)} />
        <Stat icon={MessageCircleQuestion} label="Questions answered, first 7 days" value={share(o.answered, o.asked)} detail={`${o.answered} of ${o.asked} texts`} />
        <Stat icon={BellRing} label="Alerts acted on by due time" value={share(o.alertsOnTime, o.alertsTimed)} detail={`${o.alertsOnTime} of ${o.alertsTimed}; ${o.alertsRaised} raised`} />
        <Stat icon={Clock} label="Typical staffed time to act" value={o.medianStaffedMinutes === null ? '—' : `${o.medianStaffedMinutes} min`} detail="Median, counting open hours only" />
        <Stat icon={LogOut} label="Texted STOP or withdrew" value={o.optedOut} detail={share(o.optedOut, o.enrolled)} />
      </div>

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
