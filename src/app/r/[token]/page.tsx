// The resources bulletin: no sign-in, no script needed. It shows posts by the program, never anything about a person.
import { notFound } from 'next/navigation';
import { fmtPhone } from '@/lib/phone';
import { fmtDate } from '@/lib/time';
import { COUNTY_GROUPS } from '@/lib/county-resources';
import { BULLETIN_CATEGORIES, publicBulletin, readBulletinToken } from '@/server/bulletin';
import { getCtx } from '@/server/runtime';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Resources near you', robots: { index: false, follow: false } };

export default async function BulletinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ctx = getCtx();
  const orgId = readBulletinToken(ctx, token);
  const data = orgId ? await publicBulletin(ctx, orgId) : null;
  if (!data) notFound();
  const { org, items } = data;
  const order = (c: string) => { const i = (BULLETIN_CATEGORIES as readonly string[]).indexOf(c); return i < 0 ? 99 : i; };
  const cats = [...new Set(items.map((i) => i.category))].sort((a, b) => order(a) - order(b));

  return (
    <div className="plan">
      <h1>Resources near you</h1>
      <p>Posted by {org.name}. Call before you go, since hours can change.</p>
      <div className="card">
        <h2>Need help right now?</h2>
        <p>No place to sleep, no food, or no way to get there? Call <a href="tel:211"><b>211</b></a> any hour.</p>
      </div>
      {cats.length > 0 && <h2>Posted by our team</h2>}
      {items.length === 0 && <p>Nothing is posted yet. Call <a href="tel:211"><b>211</b></a> for help near you.</p>}
      {cats.map((c) => (
        <section key={c}>
          <h2>{c}</h2>
          {items.filter((i) => i.category === c).map((i) => (
            <div className="card" key={i.id}>
              <h3 style={{ margin: '0 0 4px' }}>{i.title}</h3>
              {i.details && <p style={{ margin: '4px 0' }}>{i.details}</p>}
              {i.place && <p style={{ margin: '4px 0' }}>{i.place}{i.area && i.area !== 'Anywhere' ? ` (${i.area})` : ''}</p>}
              {i.hours && <p style={{ margin: '4px 0' }}>{i.hours}</p>}
              {i.expiresOn && <p style={{ margin: '4px 0' }}>Until {fmtDate(i.expiresOn)}</p>}
              {i.phone && <a className="btn wide" href={`tel:${i.phone}`}>Call {fmtPhone(i.phone) || i.phone}</a>}
              {i.url && <p style={{ margin: '8px 0 0' }}><a href={i.url} rel="noopener noreferrer">More information</a></p>}
            </div>
          ))}
        </section>
      ))}
      <h2>Cuyahoga County, any time</h2>
      <p>Hours can change, so call before you go.</p>
      {COUNTY_GROUPS.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          {g.items.map((i) => (
            <div className="card" key={i.name}>
              <p style={{ margin: '0 0 4px' }}><b>{i.name}</b></p>
              <p style={{ margin: '4px 0' }}>{i.note}</p>
              <a className="btn wide" href={`tel:${i.phone.replace(/\D/g, '')}`}>Call {i.phone}</a>
            </div>
          ))}
        </section>
      ))}
      {org.helpPhone && <a className="btn wide" href={`tel:${org.helpPhone.replace(/[^\d+]/g, '')}`}>Call us: {fmtPhone(org.helpPhone.replace(/\D/g, '')) || org.helpPhone}</a>}
      <p><b>Emergency: 911. Crisis, any hour: call or text 988.</b></p>
    </div>
  );
}
