// Release cards to hand out (W3, US-1). Neutral wording: nothing about jail or treatment.
import { eq } from 'drizzle-orm';
import { QrCode } from 'lucide-react';
import { db } from '@/db/client';
import * as s from '@/db/schema';
import { fmtPhone } from '@/lib/phone';
import { enrollPayload, qrDataUrl } from '@/lib/qr';
import { requireStaff } from '@/server/session';
import { PrintButton } from '../../print-button';
import { PageHead } from '../ui';

export const dynamic = 'force-dynamic';

export default async function CardsPage() {
  const staff = await requireStaff();
  const [org] = await db.select().from(s.orgs).where(eq(s.orgs.id, staff.orgId));
  if (!org.smsNumber) return <p className="err">Your organization has no text number yet.</p>;
  const qr = await qrDataUrl(enrollPayload(org.smsNumber));

  return (
    <>
      <div className="noprint">
        <PageHead icon={QrCode} title="Release cards" sub="Eight cards per sheet. Print, cut along the dashed lines, and hand out.">
          <PrintButton label="Print cards" />
        </PageHead>
      </div>
      <div className="cards">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="releasecard">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt="Code that starts a text to Anchor" width={96} height={96} />
            <div>
              <b>Anchor</b>
              <div>Text <b>START</b> to<br /><b className="num">{fmtPhone(org.smsNumber)}</b></div>
              <div className="small"><b>Need a bed, food, or a ride?</b> Help with your next step. Free to join, and optional. Message rates may apply.</div>
              <div className="small"><b>911 emergency · 988 crisis · 211 resources</b></div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
