// Demo data only. All names, numbers and providers are invented. Safe to run more than once.
import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, gt } from 'drizzle-orm';
import * as s from './schema';
import { NORTH_STAR_HOURS } from '../lib/hours';

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DIRECT_URL or DATABASE_URL is not set');
  const sql = postgres(url, { max: 1, prepare: false });
  const db = drizzle(sql);

  // The demo org uses North Star's real staffed hours, so after-hours behavior can be demonstrated.
  // The help phone is an invented number. Replace it with the organization's real line before any real use.
  await db.insert(s.orgs)
    .values({ name: 'Demo Reentry Org', smsNumber: '2165550100', helpPhone: '2165550101', hours: NORTH_STAR_HOURS, address: '123 Example Ave, Cleveland' })
    .onConflictDoUpdate({ target: s.orgs.smsNumber, set: { hours: NORTH_STAR_HOURS, address: '123 Example Ave, Cleveland' } });
  await db.insert(s.orgs).values({ name: 'Other Partner Org', smsNumber: '2165550200', staffHours: 'Mon-Fri 8am-4pm' }).onConflictDoNothing();
  const [org] = await db.select().from(s.orgs).where(eq(s.orgs.smsNumber, '2165550100'));

  await db.insert(s.staff).values([
    { orgId: org.id, name: 'Dana R.', email: 'dana@demo.test', role: 'case_manager' },
    { orgId: org.id, name: 'Priya S.', email: 'priya@demo.test', role: 'program_manager' },
  ]).onConflictDoNothing();

  const now = new Date();
  let [demo] = await db.select().from(s.people).where(eq(s.people.phone, '2165550111'));
  if (!demo) {
    [demo] = await db.insert(s.people)
      .values({ orgId: org.id, name: 'Example Participant', phone: '2165550111', status: 'active', activatedAt: now }).returning();
    await db.insert(s.consents).values({ personId: demo.id, kind: 'grant', wordingVersion: 'v1-draft-needs-legal-review', recordedBy: 'seed' });
  }
  // Keep an upcoming visit on the demo participant, so the plan page has something to show on any day.
  const [upcoming] = await db.select().from(s.appointments)
    .where(and(eq(s.appointments.personId, demo.id), eq(s.appointments.status, 'scheduled'), gt(s.appointments.startsAt, now))).limit(1);
  if (!upcoming && demo.status !== 'stopped') {
    const when = new Date(now.getTime() + 2 * 86_400_000);
    when.setUTCHours(15, 0, 0, 0); // about 10 AM in Cleveland
    await db.insert(s.appointments).values({
      personId: demo.id, provider: 'Stella Maris', type: 'Substance use treatment intake', place: '1320 Washington Ave, Cleveland, OH 44113', providerPhone: '(216) 781-0550', startsAt: when,
    });
  }
  await sql.end();
  console.log('Seeded demo organizations, staff, and one demo participant (2165550111).');
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
