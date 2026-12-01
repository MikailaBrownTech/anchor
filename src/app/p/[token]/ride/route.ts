import { planRequest } from '@/server/plan';
import { getCtx } from '@/server/runtime';

export const dynamic = 'force-dynamic';

// A plain form post, so the button works on a basic browser with no script.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await planRequest(getCtx(), token, 'ride'))) return new Response('This link does not work.', { status: 404 });
  return Response.redirect(new URL(`/p/${encodeURIComponent(token)}?sent=ride`, req.url), 303);
}
