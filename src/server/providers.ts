// Clinics and programs an organization sends people to, saved once so booking a visit is a pick, not typing.
import { and, asc, eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { audit, canManage, UserError, type Staff } from './common';

export type ProviderInput = { name: string; type?: string; place: string; phone?: string };

export async function listProviders(ctx: Ctx, staff: Staff) {
  return ctx.db.select().from(s.providers).where(eq(s.providers.orgId, staff.orgId)).orderBy(asc(s.providers.name));
}

/** Adds a provider, or updates the one with the same name. Any staff member may do this. */
export async function saveProvider(ctx: Ctx, staff: Staff, input: ProviderInput) {
  const name = input.name?.trim().slice(0, 120);
  const place = input.place?.trim().slice(0, 200);
  if (!name) throw new UserError('Enter the provider name.');
  if (!place) throw new UserError('Enter the address.');
  const values = { orgId: staff.orgId, name, place, type: input.type?.trim().slice(0, 80) || 'Treatment intake', phone: input.phone?.trim().slice(0, 30) || null };
  const [row] = await ctx.db.insert(s.providers).values(values)
    .onConflictDoUpdate({ target: [s.providers.orgId, s.providers.name], set: { place: values.place, type: values.type, phone: values.phone } })
    .returning();
  await audit(ctx, staff, 'provider.save', undefined, `provider ${row.id}`);
  return row;
}

/** Changes a saved provider, including its name. Visits already booked keep the details they were booked with. */
export async function updateProvider(ctx: Ctx, staff: Staff, id: number, input: ProviderInput) {
  const name = input.name?.trim().slice(0, 120);
  const place = input.place?.trim().slice(0, 200);
  if (!name) throw new UserError('Enter the provider name.');
  if (!place) throw new UserError('Enter the address.');
  const [clash] = await ctx.db.select({ id: s.providers.id }).from(s.providers)
    .where(and(eq(s.providers.orgId, staff.orgId), eq(s.providers.name, name)));
  if (clash && clash.id !== id) throw new UserError('Another provider already has that name.');
  const rows = await ctx.db.update(s.providers)
    .set({ name, place, type: input.type?.trim().slice(0, 80) || 'Treatment intake', phone: input.phone?.trim().slice(0, 30) || null })
    .where(and(eq(s.providers.id, id), eq(s.providers.orgId, staff.orgId))).returning();
  if (!rows.length) throw new UserError('Provider not found.');
  await audit(ctx, staff, 'provider.update', null, `provider ${id}`);
  return rows[0];
}

/** Only a program manager removes one. Visits already booked keep their own copy of the details. */
export async function removeProvider(ctx: Ctx, staff: Staff, id: number) {
  if (!canManage(staff)) throw new UserError('Only a program manager can remove a provider.');
  const rows = await ctx.db.delete(s.providers).where(and(eq(s.providers.id, id), eq(s.providers.orgId, staff.orgId))).returning();
  if (!rows.length) throw new UserError('Provider not found.');
  await audit(ctx, staff, 'provider.remove', undefined, `provider ${id}`);
}
