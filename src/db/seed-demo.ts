// A larger set of INVENTED demo people so every screen has something to show. Demo data only.
// All phones are 216-555-02xx and all emails end in @demo.test. Safe to run more than once:
// people that already exist are left alone. `npm run db:seed:demo -- --reset` removes the demo people first.
import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray, like, or } from 'drizzle-orm';
import * as s from './schema';
import { NORTH_STAR_HOURS } from '../lib/hours';

const H = 3_600_000;
const DAY = 24 * H;

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DIRECT_URL or DATABASE_URL is not set');
  const sql = postgres(url, { max: 1, prepare: false });
  const db = drizzle(sql);
  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms);
  const ahead = (ms: number) => new Date(now + ms);
  /** A day offset at a fixed time of day (UTC hour; 15 is about 10-11 AM in Cleveland). */
  const dayAt = (days: number, utcHour = 15) => {
    const d = new Date(now + days * DAY);
    d.setUTCHours(utcHour, 0, 0, 0);
    return d;
  };

  await db.insert(s.orgs)
    .values({ name: 'Demo Reentry Org', smsNumber: '2165550100', helpPhone: '2165550101', hours: NORTH_STAR_HOURS, address: '123 Example Ave, Cleveland' })
    .onConflictDoNothing();
  const [org] = await db.select().from(s.orgs).where(eq(s.orgs.smsNumber, '2165550100'));
  await db.insert(s.staff).values([
    { orgId: org.id, name: 'Dana R.', email: 'dana@demo.test', role: 'case_manager' },
    { orgId: org.id, name: 'Priya S.', email: 'priya@demo.test', role: 'program_manager' },
    { orgId: org.id, name: 'Marcus T.', email: 'marcus@demo.test', role: 'case_manager' },
  ]).onConflictDoNothing();
  const team = await db.select().from(s.staff).where(eq(s.staff.orgId, org.id));
  const dana = team.find((m) => m.email === 'dana@demo.test')!;
  const marcus = team.find((m) => m.email === 'marcus@demo.test')!;
  const priya = team.find((m) => m.email === 'priya@demo.test')!;

  await db.insert(s.providers).values([
    { orgId: org.id, name: 'Community Clinic', type: 'Treatment intake', place: '123 Example Ave, Cleveland', phone: '2165550130' },
    { orgId: org.id, name: 'Lakeside Counseling', type: 'Counseling', place: '45 Sample Rd, Cleveland', phone: '2165550131' },
    { orgId: org.id, name: 'Riverside Health', type: 'Medication visit', place: '900 Demo Blvd, Cleveland', phone: '2165550132' },
  ]).onConflictDoNothing();

  if (process.argv.includes('--reset')) {
    const old = await db.select({ id: s.people.id }).from(s.people)
      .where(or(like(s.people.phone, '21655502%'), like(s.people.phone, '21655503%'), like(s.people.email, '%@demo.test')));
    const ids = old.map((p) => p.id);
    if (ids.length) {
      await db.delete(s.messages).where(inArray(s.messages.personId, ids));
      await db.delete(s.alerts).where(inArray(s.alerts.personId, ids));
      await db.delete(s.appointments).where(inArray(s.appointments.personId, ids));
      await db.delete(s.consents).where(inArray(s.consents.personId, ids));
      await db.delete(s.people).where(inArray(s.people.id, ids));
    }
    console.log(`Removed ${ids.length} demo people.`);
  }

  type Visit = Omit<typeof s.appointments.$inferInsert, 'personId'>;
  type Alert = Partial<typeof s.alerts.$inferInsert> & { kind: string; reason: string };
  type Msg = { dir: 'in' | 'out'; body: string; at: Date; kind?: string };
  type Person = {
    name: string; phone?: string; email?: string; callsOnly?: boolean; status?: (typeof s.people.$inferInsert)['status'];
    joined: number; // days ago
    released?: number; // days before joining
    extra?: Partial<typeof s.people.$inferInsert>;
    visits?: Visit[]; alerts?: Alert[]; texts?: Msg[];
  };

  const clinic = { provider: 'Community Clinic', place: '123 Example Ave, Cleveland', type: 'Treatment intake' };
  const counseling = { provider: 'Lakeside Counseling', place: '45 Sample Rd, Cleveland', type: 'Counseling' };
  const mat = { provider: 'Riverside Health', place: '900 Demo Blvd, Cleveland', type: 'Medication visit' };
  const kept = (days: number, p = clinic, selfReported = false): Visit => ({ ...p, startsAt: dayAt(days), status: 'kept', selfReported, confirmed: true });
  const missed = (days: number, p = clinic, extra: Partial<Visit> = {}): Visit => ({ ...p, startsAt: dayAt(days), status: 'missed', missedReason: 'no ride', ...extra });
  const soon = (days: number, p = clinic, utcHour = 15): Visit => ({ ...p, startsAt: dayAt(days, utcHour), status: 'scheduled', confirmed: true });

  const people: Person[] = [
    // ---- Upcoming visits (reminders, today's visits) ----
    { name: 'Alicia Brooks', phone: '2165550201', joined: 5, released: 3, visits: [soon(1)] },
    { name: 'Terrence Hall', phone: '2165550202', joined: 4, released: 2, visits: [soon(1, counseling)] },
    { name: 'Monique Patel', phone: '2165550203', joined: 6, visits: [soon(0, mat, 21)] },
    { name: 'Devon Carter', phone: '2165550204', joined: 3, released: 1, visits: [soon(3)] },
    { name: 'Rosa Jimenez', phone: '2165550205', joined: 10, visits: [soon(5, counseling)] },
    { name: 'Calvin Reed', phone: '2165550206', joined: 2, visits: [soon(2, mat)] },
    // ---- Attendance question and recent visits ----
    { name: 'Janelle Foster', phone: '2165550207', joined: 8, visits: [kept(-1, clinic, true)],
      texts: [{ dir: 'out', body: 'Did you make it to your visit? Reply YES or NO.', at: ago(20 * H), kind: 'attendance' }, { dir: 'in', body: 'YES', at: ago(19 * H) }] },
    { name: 'Omar Haddad', phone: '2165550208', joined: 9, visits: [kept(-2)] },
    { name: 'Tasha Greene', phone: '2165550209', joined: 12, visits: [kept(-3, counseling), soon(4, counseling)] },
    // ---- Missed visits: some with an alert, some waiting for follow-up ----
    { name: 'Leon Whitaker', phone: '2165550210', joined: 7, visits: [missed(-1, clinic, { selfReported: false, sweptAt: ago(2 * H) })],
      alerts: [{ kind: 'missed', reason: 'Visit time passed with no outcome recorded.', status: 'open', dueAt: ahead(3 * H) }] },
    { name: 'Gloria Mendez', phone: '2165550211', joined: 14, visits: [missed(-2, counseling, { missedReason: 'no ID' })] },
    { name: 'Andre Coleman', phone: '2165550212', joined: 11, visits: [missed(-1, mat)] },
    { name: 'Priscilla Owens', phone: '2165550213', joined: 20, visits: [missed(-9), missed(-4, clinic, { missedReason: 'program full' })] },
    // ---- Open alerts of every kind and priority ----
    { name: 'Marvin Lewis', phone: '2165550214', joined: 3,
      alerts: [{ kind: 'help', reason: 'Asked for help by text (HELP).', status: 'open', dueAt: ahead(2 * H), createdAt: ago(40 * 60_000) }],
      texts: [{ dir: 'in', body: 'HELP', at: ago(40 * 60_000) }] },
    { name: 'Keisha Thompson', phone: '2165550215', joined: 6, visits: [soon(2)],
      alerts: [{ kind: 'ride', reason: 'Asked for a ride (RIDE).', status: 'open', dueAt: ahead(5 * H), createdAt: ago(3 * H) }],
      texts: [{ dir: 'in', body: 'RIDE', at: ago(3 * H) }] },
    { name: 'Daniel Rivera', phone: '2165550216', joined: 5, visits: [soon(1)],
      alerts: [{ kind: 'no', reason: 'Replied NO to a reminder.', status: 'claimed', ownerId: dana.id, claimedAt: ago(2 * H), createdAt: ago(6 * H), dueAt: ahead(4 * H), action: 'Called, no answer yet.' }] },
    { name: 'Bianca Walsh', phone: '2165550217', joined: 4,
      alerts: [{ kind: 'help', reason: 'Asked for help by text (HELP).', status: 'open', escalated: true, createdAt: ago(30 * H), dueAt: ago(5 * H), afterHours: true }],
      texts: [{ dir: 'in', body: 'HELP', at: ago(30 * H) }] },
    { name: 'Curtis Nguyen', phone: '2165550218', joined: 9, visits: [kept(-6)],
      alerts: [{ kind: 'no_reply', reason: 'No reply in 24 hours.', status: 'open', createdAt: ago(5 * H), dueAt: ahead(20 * H) }],
      texts: [{ dir: 'out', body: 'Reminder from our team about your next step. Reply YES to confirm.', at: ago(30 * H), kind: 'reminder' }] },
    { name: 'Felicia Dawson', phone: '2165550219', joined: 15,
      alerts: [{ kind: 'undelivered', reason: 'Message was not delivered.', status: 'claimed', ownerId: marcus.id, claimedAt: ago(H), createdAt: ago(8 * H), dueAt: ahead(24 * H) }] },
    { name: 'Hector Salazar', phone: '2165550220', joined: 2,
      alerts: [{ kind: 'new_enrollment', reason: 'Joined and needs a time with a case manager.', status: 'open', createdAt: ago(50 * 60_000), dueAt: ahead(6 * H) }] },
    { name: 'Imani Brooks', phone: '2165550221', joined: 7,
      alerts: [{ kind: 'unclear', reason: 'Three messages were not understood.', status: 'open', createdAt: ago(2 * H), dueAt: ahead(7 * H) }],
      texts: [{ dir: 'in', body: 'whats up', at: ago(2 * H) }, { dir: 'in', body: 'hello??', at: ago(2 * H) }] },
    { name: 'Walter Banks', phone: '2165550222', joined: 8, callsOnly: true, visits: [soon(2)],
      alerts: [{ kind: 'call_needed', reason: 'Calls only. A call is needed about the next visit.', status: 'open', createdAt: ago(4 * H), dueAt: ahead(3 * H) }] },
    // ---- Check-ins ----
    { name: 'Nadia Kowalski', phone: '2165550223', joined: 9, extra: { checkInsSent: 1, lastCheckInAt: ago(3 * DAY) }, visits: [kept(-5)],
      texts: [{ dir: 'out', body: 'Checking in from our team. Reply 1 if things are going OK, 2 if you need some help, 3 if you need help today.', at: ago(3 * DAY), kind: 'check_in' }] },
    { name: 'Jerome Fields', phone: '2165550224', joined: 16, extra: { checkInsSent: 2 }, visits: [kept(-10), kept(-3, counseling)],
      alerts: [{ kind: 'help', reason: 'Check-in reply 3: needs help today.', status: 'open', createdAt: ago(25 * 60_000), dueAt: ahead(H) }],
      texts: [{ dir: 'in', body: '3', at: ago(25 * 60_000) }] },
    // ---- Joined with no visit (slipping away) ----
    { name: 'Sheila Armstrong', phone: '2165550225', joined: 5 },
    { name: 'Roland Peck', phone: '2165550226', joined: 6 },
    { name: 'Yusuf Rahman', phone: '2165550227', joined: 4 },
    // ---- Stopped responding ----
    { name: 'Camille Duran', phone: '2165550228', joined: 18, extra: { missedReplies: 3 }, visits: [kept(-14)],
      texts: [{ dir: 'out', body: 'Checking in from our team.', at: ago(6 * DAY), kind: 'check_in' }, { dir: 'out', body: 'Reminder from our team.', at: ago(4 * DAY), kind: 'reminder' }] },
    // ---- Different kinds of people ----
    { name: 'Eugene Mills', phone: '2165550229', joined: 21, status: 'paused', visits: [kept(-12)] },
    { name: 'Harriet Young', phone: '2165550230', joined: 30, status: 'stopped' },
    { name: 'Victor Santos', phone: '2165550231', joined: 25, status: 'unreachable', extra: { missedReplies: 2 } },
    { name: 'Lorraine Webb', phone: '2165550232', joined: 13, extra: { sharedPhone: true }, visits: [soon(3, counseling)] },
    { name: 'Samuel Okoro', email: 'samuel.okoro@demo.test', joined: 6, visits: [soon(2)] },
    { name: 'Paulette Grant', email: 'paulette.grant@demo.test', joined: 10, visits: [kept(-4)] },
    { name: 'Gerald Pruitt', joined: 3, extra: { notes: 'No phone. Plan is printed and handed over.' }, visits: [soon(1, mat)] },
    { name: 'Ruth Ellison', phone: '2165550233', joined: 40, extra: { deletionRequestedAt: ago(26 * DAY) },
      alerts: [{ kind: 'delete_request', reason: 'Asked to remove their data.', status: 'open', createdAt: ago(26 * DAY), dueAt: ahead(4 * DAY) }] },
    { name: 'Floyd Maxwell', phone: '2165550234', joined: 1, status: 'pending' },
  ];

  // ---- A history of earlier weeks, so the outcomes charts and 7-day figures have shape ----
  const names = ['Ada Lindqvist', 'Boris Petrov', 'Chantal Roy', 'Dmitri Volkov', 'Elena Cruz', 'Farid Aziz', 'Grace Okafor', 'Hugo Martin',
    'Ines Duarte', 'Jamal Wright', 'Kira Sloan', 'Luca Bianchi', 'Mina Sato', 'Nolan Pierce', 'Odette Fox', 'Pablo Reyes', 'Quinn Harper', 'Rhea Kapoor',
    'Silas Boone', 'Tamar Levi', 'Uma Desai', 'Vince Carlo', 'Wendy Tran', 'Xavier Cole'];
  names.forEach((name, i) => {
    const weeksAgo = 1 + (i % 11); // joined 1 to 11 weeks ago
    const joined = weeksAgo * 7 + (i % 5);
    const first = -(joined - 2 - (i % 4)); // first visit a few days after joining
    const keptIt = i % 3 !== 0;
    const visits: Visit[] = [keptIt ? kept(first, i % 2 ? clinic : counseling) : missed(first, clinic, { missedReason: (['no ride', 'no ID', 'program full', 'could not reach', 'other'] as const)[i % 5] })];
    if (keptIt && i % 2 === 0) visits.push(kept(first + 7, counseling));
    people.push({
      name, phone: `21655503${String(i).padStart(2, '0')}`, joined, released: 2 + (i % 4), visits,
      alerts: keptIt ? [] : [{
        kind: 'missed', reason: 'Visit time passed with no outcome recorded.', status: 'closed', ownerId: i % 2 ? dana.id : marcus.id,
        createdAt: dayAt(first, 20), claimedAt: dayAt(first + 1, 14), closedAt: dayAt(first + 1, 16), dueAt: dayAt(first + 1, 21),
        action: 'Called and offered a new time.', failureReason: (['no ride', 'no ID', 'program full', 'could not reach', 'other'] as const)[i % 5],
      }],
    });
  });

  let added = 0;
  for (const p of people) {
    const phone = p.phone ?? null;
    const email = p.email ?? null;
    const exists = phone
      ? await db.select({ id: s.people.id }).from(s.people).where(and(eq(s.people.orgId, org.id), eq(s.people.phone, phone))).limit(1)
      : email
        ? await db.select({ id: s.people.id }).from(s.people).where(and(eq(s.people.orgId, org.id), eq(s.people.email, email))).limit(1)
        : await db.select({ id: s.people.id }).from(s.people).where(and(eq(s.people.orgId, org.id), eq(s.people.name, p.name))).limit(1);
    if (exists.length) continue;

    const created = ago(p.joined * DAY);
    const releasedOn = p.released !== undefined ? new Date(created.getTime() - p.released * DAY).toISOString().slice(0, 10) : null;
    const [row] = await db.insert(s.people).values({
      orgId: org.id, name: p.name, phone, email, status: p.status ?? 'active', createdAt: created,
      activatedAt: (p.status ?? 'active') === 'pending' ? null : created, releasedOn,
      callsOnly: p.callsOnly ?? false, ...p.extra,
    }).returning();
    await db.insert(s.consents).values({ personId: row.id, kind: 'grant', wordingVersion: 'v1-draft-needs-legal-review', recordedBy: 'seed-demo', at: created });
    // Past visits get the texts (or emails) the app would have sent, so a record's history looks real.
    // Upcoming visits get none, so the reminder automation can still be tested on them.
    const history: Msg[] = [];
    for (const v of p.visits ?? []) {
      const past = v.startsAt.getTime() < now;
      const visit = { ...v };
      if (past) {
        const when = v.startsAt.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        const remindAt = new Date(v.startsAt.getTime() - 18 * H);
        if (remindAt.getTime() > created.getTime()) {
          history.push({ dir: 'out', kind: 'visit_reminder', at: remindAt, body: `Reminder: your next visit is tomorrow, ${when}. Reply YES to confirm, RIDE for a ride, or HELP to talk to a person.` });
          history.push({ dir: 'in', at: new Date(remindAt.getTime() + 2 * H), body: 'YES' });
          visit.remindedDayBeforeAt = remindAt;
        }
        if (v.status !== 'cancelled' && v.place !== undefined) {
          const askAt = new Date(v.startsAt.getTime() + 2 * H);
          history.push({ dir: 'out', kind: 'attendance', at: askAt, body: `Did you make it to your visit on ${when}? Reply YES or NO.` });
          if (v.selfReported || v.status === 'kept') history.push({ dir: 'in', at: new Date(askAt.getTime() + H), body: v.status === 'kept' ? 'YES' : 'NO' });
          visit.askedAttendanceAt = askAt;
        }
      }
      await db.insert(s.appointments).values({ personId: row.id, ...visit });
    }
    for (const a of p.alerts ?? []) await db.insert(s.alerts).values({ orgId: org.id, personId: row.id, ...a });
    const texts: Msg[] = phone
      ? [
        { dir: 'in', body: 'START', at: created },
        { dir: 'out', body: 'Thanks for joining. Reply STOP any time to stop.', at: created, kind: 'welcome' },
        ...history, ...(p.texts ?? []),
      ]
      : email
        ? [
          { dir: 'out', body: 'Your next step: a link to join.', at: created, kind: 'invite' },
          { dir: 'in', body: 'Pressed Join', at: new Date(created.getTime() + H), kind: 'reply' },
          ...history.map((m) => (m.dir === 'in' ? { ...m, body: m.body === 'YES' ? 'Pressed Yes' : 'Pressed No', kind: 'reply' } : m)),
        ]
        : [];
    for (const m of texts.sort((a, b) => a.at.getTime() - b.at.getTime())) {
      await db.insert(s.messages).values({
        personId: row.id, channel: phone ? 'sms' : 'email', phone, email: phone ? null : email, direction: m.dir, kind: m.kind ?? 'other', body: m.body,
        status: m.dir === 'out' ? 'delivered' : 'received', at: m.at,
      });
    }
    added++;
  }

  await sql.end();
  console.log(`Added ${added} demo people (${people.length - added} already there). Team: ${[dana, marcus, priya].map((m) => m.name).join(', ')}.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
