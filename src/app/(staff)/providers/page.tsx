import { Building2, Plus } from 'lucide-react';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, canManage } from '@/server/staff';
import { listProviders } from '@/server/providers';
import { fmtWhen } from '@/lib/time';
import { addProvider, deleteProvider, editProvider, saveOpenings } from '../actions';
import { Message, PageHead, Panel, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export default async function ProvidersPage({ searchParams }: { searchParams: Promise<Flash> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const providers = await listProviders(ctx, staff);
  await audit(ctx, staff, 'view.providers');
  return (
    <>
      <Message {...await searchParams} />
      <PageHead icon={Building2} title={`Providers (${providers.length})`} sub="Save each clinic once. Booking a visit then means picking it from a list." />
      <div className="cols main-rail">
        <Panel icon={Building2} title="Saved providers">
          {providers.length === 0 && <p className="muted">None yet. Add the first one, or tick &quot;Save this provider&quot; the next time you book a visit.</p>}
          <ul className="todo">
            {providers.map((p) => (
              <li key={p.id} style={{ display: 'block' }}>
                <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                  <div className="grow">
                    <b>{p.name}</b>
                    <div className="muted">{p.type} · {p.place}{p.phone ? ` · ${p.phone}` : ''}</div>
                  </div>
                  {canManage(staff) && (
                    <form action={deleteProvider}>
                      <input type="hidden" name="providerId" value={p.id} />
                      <button className="danger small">Remove</button>
                    </form>
                  )}
                </div>
                <form action={saveOpenings} className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
                  <input type="hidden" name="providerId" value={p.id} />
                  <label className="muted">Openings now</label>
                  <input name="openings" type="number" min={0} max={999} defaultValue={p.openings ?? ''} placeholder="?" aria-label={`Openings at ${p.name}`} style={{ width: 80 }} />
                  <button className="alt small">Save</button>
                  {p.openings === 0 && <span className="tag hot">Full</span>}
                  {p.openingsCheckedAt && <span className="muted">Checked {fmtWhen(p.openingsCheckedAt)}</span>}
                </form>
                <details>
                  <summary>Edit</summary>
                  <form action={editProvider}>
                    <input type="hidden" name="providerId" value={p.id} />
                    <label>Name<input name="name" defaultValue={p.name} required maxLength={120} /></label>
                    <label>Usual visit type<input name="type" defaultValue={p.type} maxLength={80} /></label>
                    <label>Address<input name="place" defaultValue={p.place} required maxLength={200} /></label>
                    <label>Phone<input name="phone" defaultValue={p.phone ?? ''} maxLength={30} /></label>
                    <p><button>Save changes</button></p>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel icon={Plus} title="Add or update a provider">
          <form action={addProvider}>
            <label>Name<input name="name" required maxLength={120} /></label>
            <label>Usual visit type<input name="type" defaultValue="Treatment intake" maxLength={80} /></label>
            <label>Address<input name="place" required maxLength={200} /></label>
            <label>Phone<input name="phone" maxLength={30} /></label>
            <p className="muted">Using a name that is already saved updates it.</p>
            <p><button>Save provider</button></p>
          </form>
        </Panel>
      </div>
    </>
  );
}
