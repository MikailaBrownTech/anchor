import { NextResponse } from 'next/server';
import { getCtx } from '@/server/runtime';
import { authorizedCron } from '@/server/scheduler';
import { runScheduled } from '@/server/scheduled';

export const dynamic = 'force-dynamic';

// For an outside scheduler. Send "Authorization: Bearer <CRON_SECRET>". Returns no personal data.
async function handle(req: Request) {
  if (!authorizedCron(req.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  await runScheduled(getCtx());
  return NextResponse.json({ ok: true });
}

export const GET = handle;
export const POST = handle;
