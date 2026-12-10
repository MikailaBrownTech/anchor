import Link from 'next/link';
import { CircleCheck, Handshake, Hourglass, UserRoundCheck, Workflow } from 'lucide-react';
import { fmtWhen } from '@/lib/time';
import { BEFORE_INTAKE, REFERRAL_STATUSES, STUCK_AFTER_DAYS, listReferrals, referralFunnel, type ReferralStatus } from '@/server/referrals';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit } from '@/server/staff';
import { changeReferral, saveOpenings } from '../actions';
import { FilterList } from '../filter-list';
import { Message, PageHead, Panel, Stat, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const tone = (s: string) => (s === 'engaged' || s === 'intake_attended' ? 'good' : s === 'declined' || s === 'lost' ? 'hot' : s === 'waitlisted' ? 'warn' : '');
const pct = (n: number | null) => (n === null ? '—' : `${n}%`);

export default async function ReferralsPage({ searchParams }: { searchParams: Promise<Flash> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const [rows, funnel] = await Promise.all([listReferrals(ctx, staff), referralFunnel(ctx, staff)]);
  await audit(ctx, staff, 'view.referrals');
  const now = ctx.now().getTime();
  const stuck = (r: (typeof rows)[number]['referral']) => BEFORE_INTAKE.includes(r.status as ReferralStatus) && now - r.statusChangedAt.getTime() > STUCK_AFTER_DAYS * 86_400_000;
  const top = Math.max(1, ...funnel.byStatus.map((x) => x.count));
  return (
    <>
      <Message {...await searchParams} />
      <PageHead icon={Workflow} title="Referrals" sub="From referred to still attending a month later. Booking and recording visits moves them along by itself." />
      <div className="tiles">
        <Stat icon={Handshake} label="Referred" value={funnel.reached.referred} />
        <Stat icon={Hourglass} label="Intake booked" value={funnel.reached.intakeBooked} detail={`${pct(funnel.shareBooked)} of referred`} />
        <Stat icon={UserRoundCheck} label="Intake attended" value={funnel.reached.intakeAttended} detail={`${pct(funnel.shareAttended)} of referred`} />
        <Stat icon={CircleCheck} label="Still attending at 30 days" value={funnel.reached.engaged} detail={`${pct(funnel.shareEngaged)} of those who attended`} />
      </div>

      <div className="cols two">
        <Panel icon={Workflow} title="Where everyone is">
          <table>
            <tbody>
              {funnel.byStatus.map(({ status, count }) => (
                <tr key={status}>
                  <td>{REFERRAL_STATUSES[status]}</td>
                  <td style={{ width: '45%' }}><div style={{ height: 10, borderRadius: 6, background: 'var(--teal)', opacity: count ? 1 : 0.15, width: `${Math.max(4, (count / top) * 100)}%` }} /></td>
                  <td><b>{count}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">{funnel.medianDaysToIntake === null ? 'No intake has been attended yet.' : `Half of those who attended did so within ${funnel.medianDaysToIntake} days of being referred.`}</p>
        </Panel>

        <Panel icon={Handshake} title="Providers">
          {funnel.byProvider.length === 0 && <p className="muted">No referrals yet.</p>}
          {funnel.byProvider.length > 0 && (
            <table>
              <thead><tr><th>Provider</th><th>Referred</th><th>Attended</th><th>Openings</th></tr></thead>
              <tbody>
                {funnel.byProvider.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}{p.waitlisted > 0 && <div className="muted">{p.waitlisted} waitlisted</div>}{p.declined > 0 && <div className="muted">{p.declined} declined</div>}</td>
                    <td>{p.referred}</td>
                    <td>{p.attended} <span className="muted">({p.referred ? Math.round((p.attended / p.referred) * 100) : 0}%)</span></td>
                    <td>
                      {p.provider ? (
                        <form action={saveOpenings} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          <input type="hidden" name="providerId" value={p.provider.id} /><input type="hidden" name="back" value="/referrals" />
                          <input name="openings" type="number" min={0} max={999} defaultValue={p.provider.openings ?? ''} aria-label={`Openings at ${p.name}`} style={{ width: 70 }} placeholder="?" />
                          <button className="alt small">Save</button>
                        </form>
                      ) : <span className="muted">Not a saved provider</span>}
                      {p.provider?.openingsCheckedAt && <div className="muted">Checked {fmtWhen(p.provider.openingsCheckedAt)}</div>}
                      {p.provider?.openings === 0 && <span className="tag hot">Full</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>

      <Panel icon={Workflow} title={`All referrals (${rows.length})`}>
        <FilterList
          label="Search by name or provider"
          empty="No referrals yet. Add one from a person's Visits tab, or book a treatment visit and one is started for you."
          limit={15}
          filters={[{ id: 'stuck', label: `Stuck over ${STUCK_AFTER_DAYS} days` }, ...(['referred', 'accepted', 'waitlisted', 'intake_scheduled', 'intake_attended', 'engaged', 'declined', 'lost'] as const).map((id) => ({ id, label: REFERRAL_STATUSES[id] }))]}
          columns={['Person', 'Provider', 'Status', 'Since', 'Move it']}
          items={rows.map(({ referral: r, personName }) => ({
            id: r.id,
            search: `${personName} ${r.providerName}`,
            sort: { Person: personName, Provider: r.providerName, Status: r.status, Since: new Date(r.statusChangedAt).getTime() },
            tags: [r.status, ...(stuck(r) ? ['stuck'] : [])],
            node: (
              <tr>
                <td><Link href={`/people/${r.personId}?tab=visits`}>{personName}</Link></td>
                <td>{r.providerName}{r.note && <div className="muted">{r.note}</div>}</td>
                <td><span className={`tag ${tone(r.status)}`}>{REFERRAL_STATUSES[r.status as ReferralStatus]}</span>{stuck(r) && <> <span className="tag hot">Stuck</span></>}</td>
                <td className="muted">{fmtWhen(r.statusChangedAt)}</td>
                <td>
                  <form action={changeReferral} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <input type="hidden" name="referralId" value={r.id} /><input type="hidden" name="back" value="/referrals" />
                    <select name="status" defaultValue={r.status} aria-label="New status">
                      {(Object.keys(REFERRAL_STATUSES) as ReferralStatus[]).map((k) => <option key={k} value={k}>{REFERRAL_STATUSES[k]}</option>)}
                    </select>
                    <button className="alt small">Save</button>
                  </form>
                </td>
              </tr>
            ),
          }))}
        />
      </Panel>
    </>
  );
}
