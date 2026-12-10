// The resources bulletin: no sign-in, no script needed. It shows posts by the program, never anything about a person.
import { Anchor, Bus, Briefcase, Clock, ExternalLink, FileText, HeartPulse, House, MapPin, Phone, Scale, Shirt, Smartphone, Utensils, LifeBuoy, Info, type LucideIcon } from 'lucide-react';
import { notFound } from 'next/navigation';
import { COUNTY_GROUPS } from '@/lib/county-resources';
import { fmtPhone } from '@/lib/phone';
import { fmtDate } from '@/lib/time';
import { BULLETIN_CATEGORIES, publicBulletin, readBulletinToken } from '@/server/bulletin';
import { getCtx } from '@/server/runtime';
import './bulletin.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Resources near you', robots: { index: false, follow: false } };

const ICON: Record<string, LucideIcon> = {
  Food: Utensils, Housing: House, Jobs: Briefcase, Clothing: Shirt, Health: HeartPulse, Phones: Smartphone,
  'ID and documents': FileText, Legal: Scale, 'Getting around': Bus, Other: Info,
};
const tel = (n: string) => `tel:${n.replace(/[^\d+]/g, '')}`;
const slug = (c: string) => c.toLowerCase().replace(/[^a-z]+/g, '-');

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
    <div className="bb">
      <header className="bb-head">
        <div className="bb-brand"><Anchor aria-hidden /> Anchor · {org.name}</div>
        <h1>Resources near you</h1>
        <p>Places to sleep, eat and get help in Cuyahoga County. Hours change, so call before you go.</p>
      </header>

      <section className="bb-urgent" aria-labelledby="urgent">
        <h2 id="urgent">Need help right now?</h2>
        <p>Tap a number to call. Say you were just released.</p>
        <div className="grid">
          <a className="bb-call" href="tel:2166746700"><small>A place to sleep</small><b><Phone aria-hidden /> 216-674-6700</b></a>
          <a className="bb-call" href="tel:2167382067"><small>Food</small><b><Phone aria-hidden /> 216-738-2067</b></a>
          <a className="bb-call" href="tel:211"><small>Anything, any hour</small><b><Phone aria-hidden /> 211</b></a>
          <a className="bb-call" href="tel:988"><small>Crisis, any hour</small><b><Phone aria-hidden /> 988</b></a>
        </div>
      </section>

      {cats.length > 0 && (
        <nav className="bb-jump" aria-label="Jump to a topic">
          {cats.map((c) => <a key={c} href={`#${slug(c)}`}>{c}</a>)}
        </nav>
      )}

      {cats.length > 0 && <div className="bb-section-label">From our team</div>}
      {cats.map((c) => {
        const Icon = ICON[c] ?? Info;
        return (
          <section key={c} id={slug(c)}>
            <h2 className="bb-title"><span className="ico"><Icon aria-hidden /></span>{c}</h2>
            {items.filter((i) => i.category === c).map((i) => (
              <article className="bb-card" key={i.id}>
                {i.area && i.area !== 'Anywhere' && <span className="bb-tag">{i.area}</span>}
                <h3>{i.title}</h3>
                {i.details && <p>{i.details}</p>}
                <div className="bb-meta">
                  {i.place && <div><MapPin aria-hidden /><span>{i.place}</span></div>}
                  {i.hours && <div><Clock aria-hidden /><span>{i.hours}</span></div>}
                  {i.expiresOn && <div><Clock aria-hidden /><span>Until {fmtDate(i.expiresOn)}</span></div>}
                </div>
                {(i.phone || i.url) && (
                  <div className="bb-actions">
                    {i.phone && <a className="bb-btn" href={tel(i.phone)}><Phone aria-hidden /> Call {fmtPhone(i.phone) || i.phone}</a>}
                    {i.url && <a className="bb-btn alt" href={i.url} rel="noopener noreferrer">Website <ExternalLink aria-hidden /></a>}
                  </div>
                )}
              </article>
            ))}
          </section>
        );
      })}
      {cats.length === 0 && <div className="bb-empty">Nothing new from our team yet. The numbers below are open to everyone in the county.</div>}

      <div className="bb-section-label">Cuyahoga County, any time</div>
      {COUNTY_GROUPS.map((g) => (
        <section key={g.title}>
          <h2 className="bb-title"><span className="ico"><LifeBuoy aria-hidden /></span>{g.title}</h2>
          <div className="bb-list">
            {g.items.map((i) => (
              <div className="bb-row" key={i.name}>
                <div className="txt"><b>{i.name}</b><span>{i.note}</span></div>
                <a className="bb-btn" href={tel(i.phone)}><Phone aria-hidden /> {i.phone}</a>
              </div>
            ))}
          </div>
        </section>
      ))}

      <footer className="bb-foot">
        {org.helpPhone && <a className="bb-btn alt" href={tel(org.helpPhone)}><Phone aria-hidden /> Call our team: {fmtPhone(org.helpPhone.replace(/\D/g, '')) || org.helpPhone}</a>}
        <b>Emergency: 911.</b> Crisis, any hour: call or text 988. This page lists services and is not a crisis line. Nothing on it is about you.
      </footer>
    </div>
  );
}
