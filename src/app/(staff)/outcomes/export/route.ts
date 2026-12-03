import { outcomes, outcomesCsv, parseRange, PERIODS, weeklyTrend } from '@/server/outcomes';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { UserError } from '@/server/staff';

export const dynamic = 'force-dynamic';

// Route handlers do not run layouts, so this checks sign-in itself. The file holds counts only, no names.
export async function GET(req: Request) {
  const staff = await requireStaff();
  const q = new URL(req.url).searchParams;
  const range = parseRange(q.get('from'), q.get('to'));
  const asked = Number(q.get('days') ?? 30);
  const days = (PERIODS as readonly number[]).includes(asked) ? asked : 30;
  const ctx = getCtx();
  try {
    const [o, trend] = await Promise.all([outcomes(ctx, staff, days, range), weeklyTrend(ctx, staff)]);
    return new Response(`﻿${outcomesCsv(o, trend, ctx.now())}`, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="anchor-outcomes.csv"',
        'cache-control': 'no-store',
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: 403 });
    throw e;
  }
}
