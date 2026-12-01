// Signed, expiring plan links (FR-6, NFR-7). No login. Token = base64url("personId.expiry").hmac
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Ctx } from './ctx';

export const PLAN_LINK_DAYS = 14;
const sign = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('base64url');

export function makePlanToken(ctx: Pick<Ctx, 'now' | 'secret'>, personId: number): string {
  const exp = ctx.now().getTime() + PLAN_LINK_DAYS * 86_400_000;
  const data = Buffer.from(`${personId}.${exp}`).toString('base64url');
  return `${data}.${sign(ctx.secret, data)}`;
}

/** Returns the person id, or null if the token is forged, malformed or expired. */
export function readPlanToken(ctx: Pick<Ctx, 'now' | 'secret'>, token: string): number | null {
  const [data, mac] = String(token ?? '').split('.');
  if (!data || !mac) return null;
  const want = Buffer.from(sign(ctx.secret, data));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [id, exp] = Buffer.from(data, 'base64url').toString().split('.').map(Number);
  if (!id || !exp || ctx.now().getTime() > exp) return null;
  return id;
}

export const planUrl = (ctx: Ctx, personId: number) => `${ctx.baseUrl}/p/${makePlanToken(ctx, personId)}`;
