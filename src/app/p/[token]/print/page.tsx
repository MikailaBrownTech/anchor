// Printed one-page plan with a tear-off card (FR-7, US-5, W3). Large print on request (NFR-20).
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtPhone } from '@/lib/phone';
import { enrollPayload, qrDataUrl } from '@/lib/qr';
import { fmtWhen } from '@/lib/time';
import { planData } from '@/server/plan';
import { getCtx } from '@/server/runtime';
import { PrintButton } from '../../../print-button';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My plan', robots: { index: false, follow: false } };

export default async function PrintedPlan({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ large?: string }> }) {
  const { token } = await params;
  const large = (await searchParams).large === '1';
  const data = await planData(getCtx(), token);
  if (!data) notFound();
  const { org, next, later, byPhone } = data;
  const qr = org.smsNumber ? await qrDataUrl(enrollPayload(org.smsNumber)) : null;

  return (
    <>
      <div className="noprint row">
        <PrintButton />
        <Link href={`/p/${token}/print${large ? '' : '?large=1'}`}>{large ? 'Normal print' : 'Large print'}</Link>
        <Link href={`/p/${token}`}>Back to plan</Link>
      </div>
      <div className={`sheet ${large ? 'large' : ''}`}>
        <h1>MY PLAN</h1>
        {next ? (
          <>
            <p><b>Next: {fmtWhen(next.startsAt)}</b></p>
            <p>{byPhone ? next.place : <>Where: {next.provider}, {next.place}</>}</p>
            {next.providerPhone && <p>Their phone: {next.providerPhone}</p>}
          </>
        ) : <p><b>Nothing is booked yet.</b> Call or come in to set a time.</p>}
        {/* Large print shows only the next step, so the sheet stays on one page. */}
        {!large && later.slice(0, 3).map((v) => <p key={v.id}>Then: {fmtWhen(v.startsAt)}</p>)}
        <p>Ride or bus notes: ______________________________</p>
        <p>
          Call for help: <b>{org.helpPhone ? fmtPhone(org.helpPhone) : '________________'}</b>
          {org.address ? <><br />Come in: {org.address}</> : null}
        </p>
        <p>If you cannot go, call and ask for help.</p>
        <p><b>Emergency: 911<br />Crisis, any hour: 988 (FrontLine Service)<br />Food, shelter and rides, any hour: 211</b></p>

        {org.smsNumber && (
          <div className="tearoff">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {qr && <img src={qr} alt="Code that starts a text to Anchor" width={120} height={120} />}
            <div>
              <b>KEEP THIS CARD</b>
              <p>Have a phone now? Text <b>START</b> to <b>{fmtPhone(org.smsNumber)}</b>, or scan the code.</p>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
