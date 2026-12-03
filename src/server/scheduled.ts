// Everything the background scheduler does on each run.
import { sendAutoTexts } from './auto-texts';
import type { Ctx } from './ctx';
import { runRetention } from './retention';
import { notifyStaff } from './staff-email';
import { sweep } from './sweep';

export async function runScheduled(ctx: Ctx) {
  await sendAutoTexts(ctx);
  await sweep(ctx);
  await notifyStaff(ctx); // after the sweep, so alerts it just raised or escalated are included
  if (process.env.RETENTION_AUTO === 'on') await runRetention(ctx);
}
