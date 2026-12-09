// The one-page plan (FR-6, NFR-5, NFR-7): no sign-in, no script needed, large buttons, plain words.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtPhone } from '@/lib/phone';
import { fmtWhen } from '@/lib/time';
import { contactLine, staffLine } from '@/server/messaging';
import { bulletinUrl } from '@/server/bulletin';
import { planData } from '@/server/plan';
import { getCtx } from '@/server/runtime';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your plan', robots: { index: false, follow: false } };

export default async function PlanPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { token } = await params;
  const { sent } = await searchParams;
  const ctx = getCtx();
  const data = await planData(ctx, token);
  if (!data) notFound();
  const { org, next, later, byPhone, directionsUrl } = data;
  const now = ctx.now();
  const callNumber = next?.providerPhone || org.helpPhone;

  return (
    <div className="plan">
      {(sent === 'ride' || sent === 'help') && (
        <p className="ok" role="status">
          {sent === 'ride' ? 'We got your ride request.' : 'We got your request for help.'} {contactLine(org, now)}
        </p>
      )}
      <h1>Your next step</h1>
      {next ? (
        <div className="card">
          <h2>{byPhone ? 'Your call' : 'Your visit'}</h2>
          <p className="when">{fmtWhen(next.startsAt)}</p>
          <p>{byPhone ? next.place : <>{next.provider}<br />{next.place}</>}</p>
          {!next.confirmed && <p className="muted">Not yet confirmed. We will text you if it changes.</p>}
        </div>
      ) : (
        <div className="card">Nothing is booked yet. A person will be in touch. You can ask for help below.</div>
      )}

      <div className="card">
        <h2>Tonight</h2>
        <p>No place to sleep, no food, or no way to get there? Call <a href="tel:211"><b>211</b></a> any hour and say you were just released. Or ask us for a ride below.</p>
        <p><a href={bulletinUrl(ctx, org.id)}>See local resources: food, clothing, jobs and more</a></p>
      </div>

      {directionsUrl && <a className="btn wide" href={directionsUrl} rel="noreferrer">Get directions</a>}
      {callNumber && (
        <a className="btn wide" href={`tel:${callNumber.replace(/[^\d+]/g, '')}`}>
          {next?.providerPhone ? 'Call them' : 'Call us'}: {fmtPhone(callNumber.replace(/\D/g, '')) || callNumber}
        </a>
      )}
      {next && !byPhone && (
        <form method="post" action={`/p/${token}/ride`}><button className="btn wide alt">I need a ride</button></form>
      )}
      <form method="post" action={`/p/${token}/help`}><button className="btn wide alt">I need help from a person</button></form>

      <p>{staffLine(org, now)} This is not a crisis service.</p>
      <div className="card crisis">
        <p><b>Emergency: <a href="tel:911">911</a></b></p>
        <p><b>Crisis, any hour: call or text <a href="tel:988">988</a></b> (FrontLine Service)</p>
        <p><b>Food, shelter and rides, any hour: call <a href="tel:211">211</a></b></p>
      </div>

      {later.length > 0 && (
        <>
          <h2>Coming up</h2>
          {later.map((v) => (
            <div key={v.id} className="card"><b>{fmtWhen(v.startsAt)}</b><br /><span className="muted">{v.place}</span></div>
          ))}
        </>
      )}
      <p><Link href={`/p/${token}/print`}>Print this plan</Link></p>
    </div>
  );
}
