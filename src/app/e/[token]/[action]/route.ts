import { EMAIL_ACTIONS, emailAction, type EmailAction } from '@/server/email-actions';
import { getCtx } from '@/server/runtime';

export const dynamic = 'force-dynamic';

// A plain form post, so the buttons work on a basic browser with no script. There is no GET on purpose.
export async function POST(req: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  const known = (EMAIL_ACTIONS as readonly string[]).includes(action);
  const ok = known && (await emailAction(getCtx(), token, action as EmailAction));
  const back = `/e/${encodeURIComponent(token)}`;
  // After "not for me" the link stops working, so there is no page to go back to.
  if (ok && action === 'wrong') {
    return new Response('Thank you. We removed this email address.', {
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  return Response.redirect(new URL(ok ? `${back}?done=${action}` : back, req.url), 303);
}
