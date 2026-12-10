import Link from 'next/link';
import { BusFront, Car, CircleCheck, Route } from 'lucide-react';
import { fmtWhen } from '@/lib/time';
import { RIDE_KINDS, listRides, rideStats, ridesToArrange, type RideKind } from '@/server/rides';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit } from '@/server/staff';
import { arrangeRideFor, changeRide } from '../actions';
import { FilterList } from '../filter-list';
import { Message, PageHead, Panel, Stat, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const monthName = (key: string) => new Date(`${key}-01T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });

export default async function RidesPage({ searchParams }: { searchParams: Promise<Flash> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const [rides, stats, todo] = await Promise.all([listRides(ctx, staff), rideStats(ctx, staff), ridesToArrange(ctx, staff)]);
  await audit(ctx, staff, 'view.rides');
  return (
    <>
      <Message {...await searchParams} />
      <PageHead icon={Car} title="Rides" sub="Bus passes and rides, and the visits that still need one" />
      <div className="tiles">
        <Stat icon={BusFront} label="Bus passes this month" value={stats.thisMonth.bus_pass} />
        <Stat icon={Car} label="Rides this month" value={stats.thisMonth.ride} />
        <Stat icon={Route} label="Arranged, not yet done" value={stats.arranged} />
        <Stat icon={CircleCheck} label="Visits to arrange" value={todo.length} tone={todo.length ? 'warn' : ''} />
      </div>

      <Panel icon={Route} title={`Visits that need a ride in the next 3 days (${todo.length})`}>
        {todo.length === 0 && <p className="muted">Nothing to arrange. Visits show here when staff mark them as needing a ride, or the person has missed one before for lack of a ride.</p>}
        <ul className="todo">
          {todo.map(({ visit, personName, why }) => (
            <li key={visit.id} style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <Link href={`/people/${visit.personId}?tab=visits`}><b>{personName}</b></Link>
                <div className="muted">{fmtWhen(visit.startsAt)} · {why}</div>
              </div>
              <form action={arrangeRideFor} className="row">
                <input type="hidden" name="visitId" value={visit.id} />
                <input name="pickupPlace" placeholder="Pickup place (optional)" maxLength={200} aria-label="Pickup place (optional)" style={{ maxWidth: 220 }} />
                <button name="kind" value="bus_pass" className="alt small">Bus pass</button>
                <button name="kind" value="ride" className="small">Ride</button>
              </form>
            </li>
          ))}
        </ul>
        {todo.length > 0 && <p className="muted">Pressing a button logs it and texts the person that it is arranged. Pickup places are for staff only and are never texted.</p>}
      </Panel>

      <div className="cols two">
        <Panel icon={Car} title="Rides log">
          <FilterList
            label="Search by name"
            empty="No rides yet."
            limit={12}
            filters={[{ id: 'arranged', label: 'Arranged' }, { id: 'done', label: 'Done' }, { id: 'cancelled', label: 'Cancelled' }]}
            columns={['Person', 'Type', 'Visit', 'Pickup', 'Status', '']}
            items={rides.map(({ ride, personName, visitAt, byName }) => ({
              id: ride.id,
              search: `${personName} ${RIDE_KINDS[ride.kind as RideKind] ?? ''}`,
              sort: { Person: personName, Type: RIDE_KINDS[ride.kind as RideKind] ?? ride.kind, Visit: visitAt ? new Date(visitAt).getTime() : null, Pickup: ride.pickupAt ? new Date(ride.pickupAt).getTime() : null, Status: ride.status },
              tags: [ride.status],
              node: (
                <tr>
                  <td><Link href={`/people/${ride.personId}?tab=visits`}>{personName}</Link><div className="muted">{byName ? `by ${byName}` : ''} {fmtWhen(ride.createdAt)}</div></td>
                  <td>{RIDE_KINDS[ride.kind as RideKind] ?? ride.kind}</td>
                  <td>{visitAt ? fmtWhen(visitAt) : <span className="muted">none</span>}</td>
                  <td>{ride.pickupPlace || ride.pickupAt ? <>{ride.pickupPlace}{ride.pickupAt ? <div className="muted">{fmtWhen(ride.pickupAt)}</div> : null}</> : <span className="muted">not recorded</span>}</td>
                  <td><span className={`tag ${ride.status === 'done' ? 'good' : ride.status === 'cancelled' ? '' : 'warn'}`}>{ride.status}</span></td>
                  <td>
                    {ride.status === 'arranged' && (
                      <form action={changeRide} className="row">
                        <input type="hidden" name="rideId" value={ride.id} />
                        <button name="status" value="done" className="small">Done</button>
                        <button name="status" value="cancelled" className="alt small">Cancel</button>
                      </form>
                    )}
                  </td>
                </tr>
              ),
            }))}
          />
        </Panel>

        <Panel icon={BusFront} title="By month">
          {stats.months.length === 0 && <p className="muted">No rides yet.</p>}
          {stats.months.length > 0 && (
            <table>
              <thead><tr><th>Month</th><th>Bus passes</th><th>Rides</th><th>Total</th></tr></thead>
              <tbody>
                {stats.months.map((m) => <tr key={m.key}><td>{monthName(m.key)}</td><td>{m.bus_pass}</td><td>{m.ride}</td><td><b>{m.bus_pass + m.ride}</b></td></tr>)}
              </tbody>
            </table>
          )}
          <p className="muted">Counts only. Cancelled rides are left out.</p>
        </Panel>
      </div>
    </>
  );
}
