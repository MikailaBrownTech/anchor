import { simEnabled } from '@/lib/sim';
import { handleInbound } from '@/server/messaging';
import { getCtx } from '@/server/runtime';

export const dynamic = 'force-dynamic';

// Demo phone simulator. Disabled in production.
export async function POST(req: Request) {
  if (!simEnabled()) return new Response('Not found', { status: 404 });
  const form = await req.formData();
  const phone = String(form.get('phone') ?? '');
  const to = String(form.get('to') ?? '');
  // The page disables Send for an empty message; this is the same rule on the server.
  if (String(form.get('body') ?? '').trim()) await handleInbound(getCtx(), phone, to, form.get('body'));
  const q = new URLSearchParams({ phone, to });
  return Response.redirect(new URL(`/sim?${q}`, req.url), 303);
}
