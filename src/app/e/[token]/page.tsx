// The page behind an email link: large buttons, plain words, no sign-in, no script needed. It names nobody
// and shows no provider or visit type.
import { notFound } from 'next/navigation';
import { fmtWhen } from '@/lib/time';
import { emailPage, type EmailAction } from '@/server/email-actions';
import { getCtx } from '@/server/runtime';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your next step', robots: { index: false, follow: false } };

const DONE: Record<string, string> = {
  join: 'You are signed up. Check your email for what comes next.',
  confirm: 'Thank you. See you then.',
  ride: 'We got your ride request. A person will contact you.',
  help: 'We got your request for help. A person will contact you.',
  yes: 'Glad you made it.',
  no: 'Thanks for telling us. A person will contact you to set a new time.',
  good: 'Glad to hear it.',
  hard: 'Thank you for telling us. A person will contact you.',
  urgent: 'We got your message. If you cannot wait, call 911 or 988 now.',
  stop: 'These emails have stopped.',
};

export default async function EmailLinkPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const { token } = await params;
  const { done } = await searchParams;
  const data = await emailPage(getCtx(), token);
  if (!data) notFound();
  const { status, joined, canJoin, checkingIn, next, asking, planUrl, staff } = data;
  const button = (action: EmailAction, label: string, alt = false) => (
    <form method="post" action={`/e/${token}/${action}`}><button className={`btn wide ${alt ? 'alt' : ''}`}>{label}</button></form>
  );

  return (
    <div className="plan">
      {done && DONE[done] && <p className="ok" role="status">{DONE[done]}</p>}
      <h1>Your next step</h1>

      {status === 'pending' && (
        <>
          <p>We can email you the time of your next visit and help you get there. Joining is optional.</p>
          {button('join', 'Join')}
          {button('wrong', 'This is not for me', true)}
        </>
      )}

      {status === 'stopped' && (
        <>
          <div className="card">You are not getting these emails.</div>
          {canJoin && button('join', 'Join again')}
        </>
      )}

      {joined && (
        <>
          {asking && (
            <div className="card">
              <h2>Did you make it?</h2>
              <p className="when">{fmtWhen(asking.startsAt)}</p>
              {button('yes', 'Yes, I made it')}
              {button('no', 'No, I did not', true)}
            </div>
          )}
          {checkingIn && (
            <div className="card">
              <h2>How are things going?</h2>
              {button('good', 'Things are OK')}
              {button('hard', 'Things are hard', true)}
              {button('urgent', 'I need help now', true)}
            </div>
          )}
          {next ? (
            <div className="card">
              <h2>{next.byPhone ? 'Your call' : 'Your next visit'}</h2>
              <p className="when">{fmtWhen(next.startsAt)}</p>
              {button('confirm', 'I will be there')}
              {!next.byPhone && button('ride', 'I need a ride', true)}
            </div>
          ) : !asking && <div className="card">Nothing is booked yet. You can ask for help below.</div>}
          {button('help', 'I need help from a person', true)}
          {planUrl && <p><a href={planUrl}>See your plan and directions</a></p>}
        </>
      )}

      <p>{staff} This is not a crisis service.</p>
      <div className="card crisis">
        <p><b>Emergency: <a href="tel:911">911</a></b></p>
        <p><b>Crisis, any hour: call or text <a href="tel:988">988</a></b> (FrontLine Service)</p>
        <p><b>Food, shelter and rides, any hour: call <a href="tel:211">211</a></b></p>
      </div>
      {joined && button('stop', 'Stop these emails', true)}
    </div>
  );
}
