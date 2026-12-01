// Numbers whose owner told us we have the wrong number (FR-40). Their records are removed, so we keep only
// a keyed fingerprint, never the number, to avoid messaging or re-adding them. Their own START lifts it.
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';

const fingerprint = (ctx: Ctx, phone: string) => createHmac('sha256', ctx.secret).update(`wrong-number:${phone}`).digest('hex');

export async function isSuppressed(ctx: Ctx, phone: string): Promise<boolean> {
  const [row] = await ctx.db.select().from(s.suppressedNumbers).where(eq(s.suppressedNumbers.phoneHash, fingerprint(ctx, phone)));
  return !!row;
}

export async function suppress(ctx: Ctx, phone: string) {
  await ctx.db.insert(s.suppressedNumbers).values({ phoneHash: fingerprint(ctx, phone), at: ctx.now() }).onConflictDoNothing();
}

export async function unsuppress(ctx: Ctx, phone: string) {
  await ctx.db.delete(s.suppressedNumbers).where(eq(s.suppressedNumbers.phoneHash, fingerprint(ctx, phone)));
}
