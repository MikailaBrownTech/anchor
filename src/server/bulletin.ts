// The resources bulletin: short posts caseworkers add (a food pantry, a job fair, a clothing closet) that participants
// can open from a text (RESOURCES), their email page or their plan. The bulletin belongs to the organization, not to a
// person, so its page shows nothing about anyone: the link is signed only so it cannot be guessed for other programs.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, gte, isNull, or } from 'drizzle-orm';
import * as s from '@/db/schema';
import { normPhone } from '@/lib/phone';
import { localDateKey } from '@/lib/time';
import type { Ctx } from './ctx';
import { audit, canManage, UserError, type Staff } from './common';

export const BULLETIN_CATEGORIES = ['Food', 'Housing', 'Jobs', 'Clothing', 'Health', 'Phones', 'ID and documents', 'Legal', 'Getting around', 'Other'] as const;
export const LIMITS = { title: 80, details: 300, place: 120, hours: 80, area: 40, url: 300 };

export type BulletinInput = { title: string; category: string; area: string; details: string; place: string; hours: string; phone: string; url: string; expiresOn: string };
export type BulletinItem = typeof s.bulletinItems.$inferSelect;

// ---- The link -----------------------------------------------------------------------------------------------------

const sign = (secret: string, data: string) => createHmac('sha256', secret).update(`bulletin:${data}`).digest('base64url').slice(0, 22);

export function makeBulletinToken(ctx: Pick<Ctx, 'secret'>, orgId: number): string {
  const data = Buffer.from(String(orgId)).toString('base64url');
  return `${data}.${sign(ctx.secret, data)}`;
}

/** The organization id, or null if the link is forged or malformed. Bulletin links do not expire. */
export function readBulletinToken(ctx: Pick<Ctx, 'secret'>, token: string): number | null {
  const [data, mac] = String(token ?? '').split('.');
  if (!data || !mac) return null;
  const want = Buffer.from(sign(ctx.secret, data));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const id = Number(Buffer.from(data, 'base64url').toString());
  return Number.isInteger(id) && id > 0 ? id : null;
}

export const bulletinUrl = (ctx: Ctx, orgId: number) => `${ctx.baseUrl}/r/${makeBulletinToken(ctx, orgId)}`;

/** Words that ask for the bulletin by text, after normalizing: "resources", "see resources near me", "local resources". */
export const isResourcesWord = (word: string) => /^(SEE |SHOW |SEND |ANY )?(ME )?(LOCAL )?RESOURCES?( NEAR ME| NEARBY| PLEASE)?$/.test(word);

// ---- Reading ------------------------------------------------------------------------------------------------------

const live = (ctx: Ctx) => or(isNull(s.bulletinItems.expiresOn), gte(s.bulletinItems.expiresOn, localDateKey(ctx.now())));

/** What a participant sees: current posts, grouped later by category. */
export async function publicBulletin(ctx: Ctx, orgId: number) {
  const [org] = await ctx.db.select({ name: s.orgs.name, helpPhone: s.orgs.helpPhone }).from(s.orgs).where(eq(s.orgs.id, orgId));
  if (!org) return null;
  const items = await ctx.db.select().from(s.bulletinItems)
    .where(and(eq(s.bulletinItems.orgId, orgId), isNull(s.bulletinItems.removedAt), live(ctx)))
    .orderBy(asc(s.bulletinItems.category), desc(s.bulletinItems.createdAt));
  return { org, items };
}

/** What staff see: every post not removed, with who added it, newest first. Expired ones are marked so they can be cleared. */
export async function staffBulletin(ctx: Ctx, staff: Staff) {
  const today = localDateKey(ctx.now());
  const rows = await ctx.db.select({ item: s.bulletinItems, by: s.staff.name }).from(s.bulletinItems)
    .leftJoin(s.staff, eq(s.staff.id, s.bulletinItems.createdBy))
    .where(and(eq(s.bulletinItems.orgId, staff.orgId), isNull(s.bulletinItems.removedAt)))
    .orderBy(desc(s.bulletinItems.createdAt), desc(s.bulletinItems.id));
  return rows.map((r) => ({ ...r.item, by: r.by, expired: !!r.item.expiresOn && r.item.expiresOn < today }));
}

// ---- Writing ------------------------------------------------------------------------------------------------------

const clip = (v: string | undefined, max: number) => (v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

export async function addBulletinItem(ctx: Ctx, staff: Staff, input: BulletinInput) {
  const title = clip(input.title, LIMITS.title);
  if (!title) throw new UserError('Give the post a short title, like "Free lunch at St. Paul\'s".');
  const category = (BULLETIN_CATEGORIES as readonly string[]).includes(input.category) ? input.category : null;
  if (!category) throw new UserError('Choose a category.');
  if ((input.details ?? '').trim().length > LIMITS.details) throw new UserError(`Keep the details under ${LIMITS.details} characters. Short is easier to read on a phone.`);

  const rawPhone = (input.phone ?? '').trim();
  const phone = rawPhone ? normPhone(rawPhone) : null;
  if (rawPhone && !phone) throw new UserError('Enter a 10-digit phone number, or leave it blank.');

  const url = (input.url ?? '').trim();
  if (url && (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(url) || url.length > LIMITS.url)) throw new UserError('Enter a full web address starting with https://, or leave it blank.');

  const expiresOn = (input.expiresOn ?? '').trim() || null;
  if (expiresOn) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) || Number.isNaN(Date.parse(expiresOn))) throw new UserError('Enter the last day as a date, or leave it blank.');
    if (expiresOn < localDateKey(ctx.now())) throw new UserError('The last day has already passed.');
  }

  const [row] = await ctx.db.insert(s.bulletinItems).values({
    orgId: staff.orgId, title, category, area: clip(input.area, LIMITS.area) || 'Anywhere', details: clip(input.details, LIMITS.details),
    place: clip(input.place, LIMITS.place) || null, hours: clip(input.hours, LIMITS.hours) || null, phone, url: url || null, expiresOn,
    createdBy: staff.id, createdAt: ctx.now(),
  }).returning();
  await audit(ctx, staff, 'bulletin.add', null, `post ${row.id}`);
  return row;
}

/** The author can take a post down, and so can a program manager. It is hidden, not deleted, so the audit stays whole. */
export async function removeBulletinItem(ctx: Ctx, staff: Staff, id: number) {
  const [row] = await ctx.db.select().from(s.bulletinItems).where(and(eq(s.bulletinItems.id, id), eq(s.bulletinItems.orgId, staff.orgId)));
  if (!row || row.removedAt) throw new UserError('Post not found.');
  if (row.createdBy !== staff.id && !canManage(staff)) throw new UserError('Only the person who posted it, or a program manager, can take it down.');
  await ctx.db.update(s.bulletinItems).set({ removedAt: ctx.now() }).where(eq(s.bulletinItems.id, id));
  await audit(ctx, staff, 'bulletin.remove', null, `post ${id}`);
}
