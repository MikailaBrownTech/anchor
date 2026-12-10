// A larger set of INVENTED people so every screen has something to show. Demo data only.
// The people are made up (phones 216-555-02xx and 03xx, emails @demo.test). The providers are real organizations
// in Northeast Ohio, with details taken from public listings; check a number before relying on it.
// Every text and email in the history is built from the app's own wording (templates.ts and email.ts), so it reads
// as the real thing. Safe to run more than once: people that already exist are left alone.
// `npm run db:seed:demo -- --reset` removes the demo people and providers first.
import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray, like, or } from 'drizzle-orm';
import * as s from './schema';
import { NORTH_STAR_HOURS } from '../lib/hours';
import { fmtWhen } from '../lib/time';
import { EMAIL_WORDING, emailText, makeEmailToken } from '../server/email';
import { contactLine, staffLine, T } from '../server/messaging';
import { makePlanToken } from '../server/plan-token';
import { fill, LIBRARY, type Message } from '../server/templates';

const H = 3_600_000;
const DAY = 24 * H;

// ---- Real providers in Northeast Ohio -------------------------------------------------------------------
const PROVIDERS = {
  stella: { name: 'Stella Maris', type: 'Substance use treatment intake', place: '1320 Washington Ave, Cleveland, OH 44113', phone: '(216) 781-0550' },
  frontline: { name: 'FrontLine Service', type: 'Mental health assessment', place: '1744 Payne Ave, Cleveland, OH 44114', phone: '(216) 623-6555' },
  hitchcock: { name: 'Hitchcock Center for Women', type: 'Treatment intake (women)', place: '1227 Ansel Rd, Cleveland, OH 44108', phone: '(216) 421-0662' },
  murtis: { name: 'Murtis Taylor Human Services System', type: 'Behavioral health intake', place: '13422 Kinsman Rd, Cleveland, OH 44120', phone: '(216) 283-4400' },
  nfp: { name: 'Neighborhood Family Practice', type: 'Behavioral health visit', place: '3569 Ridge Rd, Cleveland, OH 44102', phone: '(216) 281-0872' },
  metro: { name: 'MetroHealth Addiction & Recovery Care', type: 'Addiction and recovery care intake', place: '6835 Broadway Ave, Cleveland, OH 44105', phone: '(216) 778-4428' },
  catholic: { name: 'Catholic Charities Diocese of Cleveland', type: 'Counseling intake', place: '2346 W 14th St, Cleveland, OH 44113', phone: '(800) 860-7373' },
  recovery: { name: 'Recovery Resources', type: 'Treatment intake', place: '4269 Pearl Rd, Cleveland, OH 44109', phone: '(216) 431-4131' },
  oriana: { name: 'Oriana House (Fannie M. Lewis CCTC)', type: 'Treatment program intake', place: '1829 E 55th St, Cleveland, OH 44103', phone: '(216) 881-7882' },
} as const;
type Prov = (typeof PROVIDERS)[keyof typeof PROVIDERS];
const LIST: Prov[] = Object.values(PROVIDERS);
const asVisit = (p: Prov) => ({ provider: p.name, type: p.type, place: p.place, providerPhone: p.phone });

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DIRECT_URL or DATABASE_URL is not set');
  const secret = process.env.PLAN_SECRET;
  if (!secret) throw new Error('PLAN_SECRET is not set');
  const sql = postgres(url, { max: 1, prepare: false });
  const db = drizzle(sql);
  const now = Date.now();
  const baseUrl = process.env.SEED_BASE_URL ?? process.env.BASE_URL ?? 'https://anchor-theta-ten.vercel.app';
  const ago = (ms: number) => new Date(now - ms);
  const ahead = (ms: number) => new Date(now + ms);
  /** A day offset at a fixed time of day (UTC hour; 15 is about 10-11 AM in Cleveland). */
  const dayAt = (days: number, utcHour = 15) => {
    const d = new Date(now + days * DAY);
    d.setUTCHours(utcHour, 0, 0, 0);
    // Visits never fall on a weekend: past ones move earlier, coming ones later.
    while ([0, 6].includes(d.getUTCDay())) d.setTime(d.getTime() + (days < 0 ? -DAY : DAY));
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

  if (process.argv.includes('--reset')) {
    const old = await db.select({ id: s.people.id }).from(s.people)
      .where(or(like(s.people.phone, '21655502%'), like(s.people.phone, '21655503%'), like(s.people.email, '%@demo.test')));
    const ids = old.map((p) => p.id);
    if (ids.length) {
      await db.delete(s.messages).where(inArray(s.messages.personId, ids));
      await db.delete(s.referrals).where(inArray(s.referrals.personId, ids));
      await db.delete(s.barriers).where(inArray(s.barriers.personId, ids));
      await db.delete(s.personNotes).where(inArray(s.personNotes.personId, ids));
      await db.delete(s.rides).where(inArray(s.rides.personId, ids));
      await db.delete(s.alerts).where(inArray(s.alerts.personId, ids));
      await db.delete(s.appointments).where(inArray(s.appointments.personId, ids));
      await db.delete(s.consents).where(inArray(s.consents.personId, ids));
      await db.delete(s.people).where(inArray(s.people.id, ids));
    }
    await db.delete(s.providers).where(eq(s.providers.orgId, org.id));
    console.log(`Removed ${ids.length} demo people and the saved providers.`);
  }

  // How many new people each provider said they could take, and when it was last checked (null where nobody has asked).
  const OPENINGS: Record<string, [number | null, number]> = {
    'Stella Maris': [2, 1], 'FrontLine Service': [0, 2], 'Hitchcock Center for Women': [1, 3], 'Murtis Taylor Human Services System': [5, 1],
    'Neighborhood Family Practice': [null, 0], 'MetroHealth Addiction & Recovery Care': [3, 6], 'Catholic Charities Diocese of Cleveland': [0, 20],
    'Recovery Resources': [null, 0], 'Oriana House (Fannie M. Lewis CCTC)': [2, 4],
  };
  await db.insert(s.providers).values(LIST.map((p) => {
    const [openings, daysAgo] = OPENINGS[p.name] ?? [null, 0];
    return { orgId: org.id, name: p.name, type: p.type, place: p.place, phone: p.phone, openings, openingsCheckedAt: openings === null ? null : ago(daysAgo * DAY) };
  })).onConflictDoNothing();

  // ---- Wording, from the app itself ------------------------------------------------------------------
  const text = (m: Message) => fill(LIBRARY[m.key].body, m.vars);
  const planLink = (personId: number, at: Date) => `${baseUrl}/p/${makePlanToken({ now: () => at, secret }, personId)}`;
  const emailLink = (personId: number, email: string, at: Date) => `${baseUrl}/e/${makeEmailToken({ now: () => at, secret }, { id: personId, email })}`;
  /** What the app says in reply to a word a person sends. */
  const replyTo = (word: string, at: Date): Message => {
    const contact = contactLine(org, at);
    switch (word.toUpperCase()) {
      case 'HELP': case 'CALL ME': case '2': case '3': return T.help(contact, org.helpPhone);
      case 'RIDE': return T.ride(contact);
      case 'NO': return T.no(contact, org.helpPhone);
      case '1': return T.good();
      case 'YES': return T.confirmed();
      default: return T.unrecognized();
    }
  };

  type Visit = Omit<typeof s.appointments.$inferInsert, 'personId'>;
  type Alert = Partial<typeof s.alerts.$inferInsert> & { kind: string; reason: string };
  type Say = { at: Date; word: string };
  type Person = {
    name: string; phone?: string; email?: string; callsOnly?: boolean; status?: (typeof s.people.$inferInsert)['status'];
    joined: number; // days ago
    released?: number; // days before joining
    extra?: Partial<typeof s.people.$inferInsert>;
    visits?: Visit[]; alerts?: Alert[];
    /** Words the person sent, each answered the way the app answers it. */
    says?: Say[];
    /** A text the app sent that nobody answered. */
    unanswered?: { at: Date; message: Message; kind: string }[];
    /** Notes staff have written. */
    notes?: { body: string; at: Date; ai?: boolean; by?: 'dana' | 'marcus' | 'priya' }[];
    /** Bus passes and rides already arranged. */
    rides?: { kind: 'bus_pass' | 'ride'; status: string; at: Date; pickupPlace?: string; pickupMinutesBefore?: number; note?: string; visitIndex?: number }[];
    /** Added before release: due out this many days from now, with nothing texted yet. */
    releasesInDays?: number;
    barriers?: { kind: 'id' | 'insurance' | 'phone' | 'transport' | 'housing' | 'other'; status: 'open' | 'in_progress' | 'resolved' | 'not_needed'; note?: string; daysAgo?: number }[];
    referral?: { provider: Prov; status: string; daysAgo: number; note?: string };
    /** Where they are in booking a case manager contact. */
    booking?: 'phone' | 'visit' | 'choosing' | 'asked';
  };

  const kept = (days: number, p: Prov, selfReported = false): Visit => ({ ...asVisit(p), startsAt: dayAt(days), status: 'kept', selfReported, confirmed: true });
  const missed = (days: number, p: Prov, extra: Partial<Visit> = {}): Visit => ({ ...asVisit(p), startsAt: dayAt(days), status: 'missed', missedReason: 'no ride', ...extra });
  const soon = (days: number, p: Prov, utcHour = 15): Visit => ({ ...asVisit(p), startsAt: dayAt(days, utcHour), status: 'scheduled', confirmed: true });
  /** A phone call or visit with a case manager, booked by text (the enrollment step before a treatment visit). */
  /** The next weekday at or after this many days from now, because staff are only in on weekdays. */
  const weekday = (days: number, utcHour: number) => {
    const d = dayAt(days, utcHour);
    while ([0, 6].includes(d.getUTCDay())) d.setTime(d.getTime() + DAY);
    return d;
  };
  const contact = (days: number, mode: 'phone' | 'visit', utcHour = 15): Visit => ({
    kind: 'contact', provider: org.name, startsAt: weekday(days, utcHour), status: 'scheduled', confirmed: true,
    type: mode === 'phone' ? 'Phone call with a case manager' : 'Visit with a case manager',
    place: mode === 'phone' ? 'We will call you at this number' : (org.address ?? 'Our office'),
  });

  const P = PROVIDERS;
  const people: Person[] = [
    // ---- Upcoming visits (reminders, today's visits) ----
    { name: 'Alicia Brooks', phone: '2165550201', joined: 5, released: 3, visits: [soon(1, P.stella)] },
    { name: 'Terrence Hall', phone: '2165550202', joined: 4, released: 2, visits: [soon(1, P.frontline)] },
    { name: 'Monique Patel', phone: '2165550203', joined: 6, visits: [soon(0, P.metro, 21)] },
    { name: 'Devon Carter', phone: '2165550204', joined: 3, released: 1, visits: [soon(3, P.murtis)] },
    { name: 'Rosa Jimenez', phone: '2165550205', joined: 10, visits: [soon(5, P.catholic)] },
    { name: 'Calvin Reed', phone: '2165550206', joined: 2, visits: [{ ...soon(2, P.recovery), rideNeeded: true }] },
    // ---- Attendance question and recent visits ----
    { name: 'Janelle Foster', phone: '2165550207', joined: 8, visits: [kept(-1, P.hitchcock, true)] },
    { name: 'Omar Haddad', phone: '2165550208', joined: 9, visits: [kept(-2, P.murtis)] },
    { name: 'Tasha Greene', phone: '2165550209', joined: 12, visits: [kept(-3, P.frontline), soon(4, P.frontline)],
      notes: [
        { at: ago(3 * DAY), body: 'Kept her first visit. She said the bus was easy and she would like the same time next week. Booked it.', by: 'marcus' },
        { at: ago(9 * DAY), body: 'Intake call. Agreed to texts. Prefers mornings. Backup contact is her sister.', by: 'marcus' },
      ] },
    // ---- Missed visits: some with an alert, some waiting for follow-up ----
    { name: 'Leon Whitaker', phone: '2165550210', joined: 7, visits: [missed(-1, P.stella, { sweptAt: ago(2 * H) })],
      alerts: [{ kind: 'missed', reason: 'Visit time passed. Record whether it was kept or missed.', status: 'open', dueAt: ahead(3 * H) }] },
    { name: 'Gloria Mendez', phone: '2165550211', joined: 14, visits: [missed(-2, P.catholic, { missedReason: 'no ID' })] },
    { name: 'Andre Coleman', phone: '2165550212', joined: 11, visits: [missed(-1, P.metro)] },
    { name: 'Priscilla Owens', phone: '2165550213', joined: 20, visits: [missed(-9, P.nfp), missed(-4, P.nfp, { missedReason: 'program full' })],
      barriers: [{ kind: 'transport', status: 'resolved', note: 'Bus pass given', daysAgo: 8 }, { kind: 'id', status: 'in_progress', note: 'Appointment at the BMV' }],
      referral: { provider: P.nfp, status: 'waitlisted', daysAgo: 4, note: 'Program full. Waitlisted until a spot opens.' },
      notes: [
        { at: ago(4 * DAY), ai: true, body: 'Missed her second visit because the program was full. A bus pass was used for the first miss. A new time has not been booked yet; this is the next step.', by: 'dana' },
        { at: ago(8 * DAY), body: 'Arranged a bus pass after she said transportation was the problem. Gave her the crisis numbers.', by: 'dana' },
      ],
      rides: [{ kind: 'bus_pass', status: 'done', at: ago(8 * DAY), visitIndex: 0 }] },
    // ---- Open alerts of every kind and priority ----
    { name: 'Marvin Lewis', phone: '2165550214', joined: 3, booking: 'asked',
      barriers: [{ kind: 'housing', status: 'open', note: 'Staying with a cousin for now, not stable' }, { kind: 'phone', status: 'open', note: 'Phone is borrowed' }],
      notes: [{ at: ago(30 * 60_000), body: 'Texted HELP. Called the number on file, no answer. Left a voicemail asking him to call back. Will try again this afternoon.', by: 'dana' }],
      alerts: [{ kind: 'help', reason: 'Person replied HELP. Follow up today.', status: 'open', dueAt: ahead(2 * H), createdAt: ago(40 * 60_000) }],
      says: [{ at: ago(40 * 60_000), word: 'HELP' }] },
    { name: 'Keisha Thompson', phone: '2165550215', joined: 6, visits: [{ ...soon(2, P.hitchcock), rideNeeded: true }],
      alerts: [{ kind: 'ride', reason: 'Person asked for a ride (RIDE).', status: 'open', dueAt: ahead(5 * H), createdAt: ago(3 * H) }],
      says: [{ at: ago(3 * H), word: 'RIDE' }] },
    { name: 'Daniel Rivera', phone: '2165550216', joined: 5, visits: [{ ...soon(1, P.recovery), rideNeeded: true }],
      rides: [{ kind: 'ride', status: 'arranged', at: ago(2 * H), pickupPlace: 'E 55th St and Euclid Ave bus stop', pickupMinutesBefore: 90, note: 'Driver will text the case manager on arrival' }],
      alerts: [{ kind: 'no', reason: 'Person replied NO. Find out why and offer help.', status: 'claimed', ownerId: dana.id, claimedAt: ago(2 * H), createdAt: ago(6 * H), dueAt: ahead(4 * H), action: 'Called, no answer yet.' }],
      says: [{ at: ago(6 * H), word: 'NO' }] },
    { name: 'Bianca Walsh', phone: '2165550217', joined: 4, booking: 'asked',
      barriers: [{ kind: 'id', status: 'open', note: 'ID was lost at release' }],
      alerts: [{ kind: 'help', reason: 'Person replied HELP. Follow up today.', status: 'open', escalated: true, createdAt: ago(30 * H), dueAt: ago(5 * H), afterHours: true }],
      says: [{ at: ago(30 * H), word: 'HELP' }] },
    { name: 'Curtis Nguyen', phone: '2165550218', joined: 9, visits: [kept(-6, P.murtis), soon(2, P.murtis)],
      alerts: [{ kind: 'no_reply', reason: 'No reply to our text (1 in a row). Try one call.', status: 'open', createdAt: ago(5 * H), dueAt: ahead(20 * H) }],
      unanswered: [{ at: ago(30 * H), message: T.remindTomorrow(fmtWhen(dayAt(2, 15)), 'LINK'), kind: 'reminder' }] },
    { name: 'Felicia Dawson', phone: '2165550219', joined: 15,
      alerts: [{ kind: 'undelivered', reason: 'A text did not reach this number. Check it, or call.', status: 'claimed', ownerId: marcus.id, claimedAt: ago(H), createdAt: ago(8 * H), dueAt: ahead(24 * H) }] },
    { name: 'Hector Salazar', phone: '2165550220', joined: 2, booking: 'asked',
      alerts: [{ kind: 'new_enrollment', reason: 'Joined and needs a time with a case manager.', status: 'open', createdAt: ago(50 * 60_000), dueAt: ahead(6 * H) }] },
    { name: 'Imani Brooks', phone: '2165550221', joined: 7, visits: [soon(3, P.nfp)],
      alerts: [{ kind: 'unclear', reason: 'Three messages were not understood.', status: 'open', createdAt: ago(2 * H), dueAt: ahead(7 * H) }],
      says: [{ at: ago(2 * H + 4 * 60_000), word: 'whats up' }, { at: ago(2 * H + 2 * 60_000), word: 'hello??' }, { at: ago(2 * H), word: 'anyone there' }] },
    { name: 'Walter Banks', phone: '2165550222', joined: 8, callsOnly: true, visits: [soon(2, P.recovery)],
      alerts: [{ kind: 'call_needed', reason: 'Calls only. A call is needed about the next visit.', status: 'open', createdAt: ago(4 * H), dueAt: ahead(3 * H) }] },
    // ---- Check-ins ----
    { name: 'Nadia Kowalski', phone: '2165550223', joined: 9, extra: { checkInsSent: 1, lastCheckInAt: ago(3 * DAY) }, visits: [kept(-5, P.catholic)],
      unanswered: [{ at: ago(3 * DAY), message: T.checkIn(), kind: 'checkin' }] },
    { name: 'Jerome Fields', phone: '2165550224', joined: 16, extra: { checkInsSent: 2 }, visits: [kept(-10, P.stella), kept(-3, P.frontline)],
      alerts: [{ kind: 'help', reason: 'Check-in reply 3: needs help today.', status: 'open', createdAt: ago(25 * 60_000), dueAt: ahead(H) }],
      says: [{ at: ago(25 * 60_000), word: '3' }] },
    // ---- Joined, asked for a phone call or a visit with a case manager, no treatment visit yet ----
    { name: 'Sheila Armstrong', phone: '2165550225', joined: 5, booking: 'phone', visits: [contact(1, 'phone')],
      referral: { provider: P.metro, status: 'referred', daysAgo: 5, note: 'Phone call with a case manager first' },
      notes: [{ at: ago(2 * DAY), body: 'Chose a phone call for enrollment. Best time is late morning. Needs a referral to an outpatient provider after the call.', by: 'priya' }] },
    { name: 'Roland Peck', phone: '2165550226', joined: 6, booking: 'visit', visits: [contact(2, 'visit')], referral: { provider: P.murtis, status: 'accepted', daysAgo: 4 } },
    { name: 'Yusuf Rahman', phone: '2165550227', joined: 4, booking: 'choosing', referral: { provider: P.catholic, status: 'declined', daysAgo: 2, note: 'They are not taking new adults right now' }, extra: { chatState: 'awaiting_slot', chatData: { mode: 'phone' } } },
    // ---- Stopped responding ----
    { name: 'Camille Duran', phone: '2165550228', joined: 18, extra: { missedReplies: 3 }, visits: [kept(-14, P.hitchcock)],
      unanswered: [{ at: ago(6 * DAY), message: T.checkIn(), kind: 'checkin' }, { at: ago(4 * DAY), message: T.remindToday(fmtWhen(dayAt(-4)), 'LINK'), kind: 'reminder' }] },
    // ---- Different kinds of people ----
    { name: 'Eugene Mills', phone: '2165550229', joined: 21, status: 'paused', visits: [kept(-12, P.murtis)] },
    { name: 'Harriet Young', phone: '2165550230', joined: 30, status: 'stopped' },
    { name: 'Victor Santos', phone: '2165550231', joined: 25, status: 'unreachable', extra: { missedReplies: 2 } },
    { name: 'Lorraine Webb', phone: '2165550232', joined: 13, extra: { sharedPhone: true }, visits: [soon(3, P.frontline)] },
    { name: 'Samuel Okoro', email: 'samuel.okoro@demo.test', joined: 6, visits: [soon(2, P.stella)] },
    { name: 'Paulette Grant', email: 'paulette.grant@demo.test', joined: 10, visits: [kept(-4, P.metro)] },
    { name: 'Gerald Pruitt', joined: 3, extra: { notes: 'No phone. Plan is printed and handed over.' }, visits: [soon(1, P.oriana)] },
    { name: 'Ruth Ellison', phone: '2165550233', joined: 40, extra: { deletionRequestedAt: ago(26 * DAY) },
      alerts: [{ kind: 'delete_request', reason: 'Asked to remove their data.', status: 'open', createdAt: ago(26 * DAY), dueAt: ahead(4 * DAY) }] },
    { name: 'Floyd Maxwell', phone: '2165550234', joined: 1, status: 'pending' },
    // ---- Added before release: nothing is texted until the day ----
    { name: 'Darnell Pierce', phone: '2165550240', joined: 0, releasesInDays: 1, visits: [soon(4, P.stella)],
      barriers: [{ kind: 'id', status: 'open', note: 'Birth certificate is with family in Akron' }, { kind: 'insurance', status: 'in_progress', note: 'Medicaid re-application sent' }] },
    { name: 'Latoya Simmons', phone: '2165550241', joined: 0, releasesInDays: 2, visits: [soon(5, P.hitchcock)], barriers: [{ kind: 'housing', status: 'open', note: 'Shelter bed requested' }] },
    { name: 'Cedric Boyd', phone: '2165550242', joined: 0, releasesInDays: 3, barriers: [{ kind: 'phone', status: 'open', note: 'No phone, plan will be printed' }] },
    { name: 'Marisol Vega', phone: '2165550243', joined: 0, releasesInDays: 5 },
    { name: 'Tyrell Banks', phone: '2165550244', joined: 0, releasesInDays: 6, visits: [soon(8, P.recovery)] },
    { name: 'Jolene Tate', email: 'jolene.tate@demo.test', joined: 0, releasesInDays: 4, status: 'pending', barriers: [{ kind: 'transport', status: 'open' }] },
    { name: 'Rashad Odom', phone: '2165550245', joined: 0, releasesInDays: 11 },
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
    const prov = LIST[i % LIST.length];
    const visits: Visit[] = [keptIt ? kept(first, prov) : missed(first, prov, { missedReason: (['no ride', 'no ID', 'program full', 'could not reach', 'other'] as const)[i % 5] })];
    if (keptIt && i % 2 === 0) visits.push(kept(first + 7, prov));
    const firstKept = keptIt;
    const second = keptIt && i % 2 === 0;
    const old = joined > 35;
    people.push({
      name, phone: `21655503${String(i).padStart(2, '0')}`, joined, released: 2 + (i % 4), visits,
      referral: { provider: prov, daysAgo: Math.max(1, joined - 2),
        status: firstKept ? (second && old ? 'engaged' : 'intake_attended') : (old ? 'lost' : 'accepted'),
        note: firstKept ? undefined : 'Missed the intake' },
      rides: i % 4 === 1 || i % 15 === 0 ? [{ kind: i % 2 ? 'bus_pass' : 'ride', status: 'done', at: dayAt(first - 1, 20) }] : undefined,
      alerts: keptIt ? [] : [{
        kind: 'missed', reason: 'Visit time passed. Record whether it was kept or missed.', status: 'closed', ownerId: i % 2 ? dana.id : marcus.id,
        createdAt: dayAt(first, 20), claimedAt: dayAt(first + 1, 14), closedAt: dayAt(first + 1, 16), dueAt: dayAt(first + 1, 21),
        action: 'Called and offered a new time.', failureReason: (['no ride', 'no ID', 'program full', 'could not reach', 'other'] as const)[i % 5],
      }],
    });
  });

  let added = 0;
  let n = 0;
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
    const held = p.releasesInDays !== undefined;
    const releasedOn = held ? new Date(now + p.releasesInDays! * DAY).toISOString().slice(0, 10)
      : p.released !== undefined ? new Date(created.getTime() - p.released * DAY).toISOString().slice(0, 10) : null;
    const [row] = await db.insert(s.people).values({
      orgId: org.id, name: p.name, phone, email, status: p.status ?? 'active', createdAt: created,
      activatedAt: (p.status ?? 'active') === 'pending' ? null : created, releasedOn,
      callsOnly: p.callsOnly ?? false, releaseHold: held, caseManagerId: (p.status ?? 'active') === 'pending' ? null : [dana.id, marcus.id][n++ % 2], ...p.extra,
    }).returning();
    await db.insert(s.consents).values({ personId: row.id, kind: 'grant', wordingVersion: 'v1-draft-needs-legal-review', recordedBy: 'seed-demo', at: created });

    // ---- The conversation, in order, in the app's own words ----
    type Line = { at: Date; dir: 'in' | 'out'; kind: string; body: string };
    const lines: Line[] = [];
    const link = planLink(row.id, created);
    const via = (at: Date, m: Message, kind: string) => {
      if (phone) {
        const l = m.vars.link === undefined || m.vars.link === 'LINK' ? link : m.vars.link;
        lines.push({ at, dir: 'out', kind, body: text({ ...m, vars: { ...m.vars, link: l } }) });
      } else if (email && EMAIL_WORDING[m.key]) {
        lines.push({ at, dir: 'out', kind, body: emailText(EMAIL_WORDING[m.key]!(m.vars), emailLink(row.id, email, at)) });
      }
    };
    const said = (at: Date, word: string) => lines.push({ at, dir: 'in', kind: 'reply', body: phone ? word : `Pressed: ${word}` });
    const minute = (at: Date, n: number) => new Date(at.getTime() + n * 60_000);

    const treatment = (p.visits ?? []).filter((v) => (v.kind ?? 'treatment') === 'treatment').sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    // Joining (a person who never said YES has only the invitation).
    if (phone) said(created, 'START');
    via(minute(created, 0.2), T.consent(staffLine(org, created)), 'consent');
    if ((p.status ?? 'active') !== 'pending') {
      said(minute(created, 3), phone ? 'YES' : 'Join');
      if (phone) {
        via(minute(created, 3.2), T.askShared(), 'setup'); said(minute(created, 4), p.extra?.sharedPhone ? '2' : '1');
        via(minute(created, 4.2), T.askContact(), 'setup'); said(minute(created, 5), p.callsOnly ? '2' : '1');
      }
      if (p.callsOnly) via(minute(created, 5.2), T.callsOnly(contactLine(org, created)), 'setup');
      else {
        via(minute(created, 5.2), T.welcome(staffLine(org, created), link, treatment.length > 0), 'welcome');
        // A treatment visit set by staff, or a case manager contact booked by text.
        const firstContact = (p.visits ?? []).find((v) => v.kind === 'contact');
        if (treatment[0]) via(minute(created, 5.4), T.appointment(fmtWhen(treatment[0].startsAt), link), 'appointment');
        else if (p.booking) {
          via(minute(created, 5.4), T.askMode(), 'booking');
          if (p.booking !== 'asked') {
            const mode = p.booking === 'visit' ? 'visit' : 'phone';
            said(minute(created, 7), mode === 'phone' ? 'PHONE' : 'VISIT');
            const first = firstContact?.startsAt ?? weekday(1, 15);
            const times = [first, new Date(first.getTime() + 4 * H), new Date(first.getTime() + DAY)].map((d) => fmtWhen(d));
            via(minute(created, 7.2), T.pickTime(mode, times, false), 'booking');
            if (firstContact) {
              said(minute(created, 8), '1');
              via(minute(created, 8.2), T.booked(mode, fmtWhen(firstContact.startsAt), link), 'booked');
            }
          }
        }
      }
    }

    // Reminders, the question after a visit, and the replies.
    if (p.status !== 'stopped') {
      for (const v of treatment) {
        if (v.startsAt.getTime() >= now) continue;
        const when = fmtWhen(v.startsAt);
        const remindAt = new Date(v.startsAt.getTime() - 18 * H);
        if (remindAt.getTime() > created.getTime() + 20 * 60_000) {
          via(remindAt, T.remindTomorrow(when, link), 'reminder');
          if (v.status === 'kept') { said(minute(remindAt, 90), 'YES'); via(minute(remindAt, 90.2), T.confirmed(), 'other'); }
        }
        const askAt = new Date(v.startsAt.getTime() + 2 * H);
        if (askAt.getTime() < now) {
          via(askAt, T.askAttendance(when), 'attendance');
          if (v.status === 'kept') { said(minute(askAt, 40), 'YES'); via(minute(askAt, 40.2), T.attended(), 'other'); }
        }
      }
    }
    // Words the person sent, and what the app said back.
    for (const w of p.says ?? []) {
      said(w.at, w.word);
      via(minute(w.at, 0.1), replyTo(w.word, w.at), 'other');
    }
    // Texts the app sent that nobody answered.
    for (const u of p.unanswered ?? []) via(u.at, u.message, u.kind);

    const ordered = held ? [] : lines.filter((l) => l.at.getTime() <= now).sort((a, b) => a.at.getTime() - b.at.getTime());
    for (const l of ordered) {
      await db.insert(s.messages).values({
        personId: row.id, channel: phone ? 'sms' : 'email', phone, email: phone ? null : email, direction: l.dir, kind: l.kind, body: l.body,
        status: l.dir === 'out' ? 'delivered' : 'received', at: l.at,
      });
    }

    const inserted: { id: number; startsAt: Date }[] = [];
    for (const v of p.visits ?? []) {
      const past = v.startsAt.getTime() < now && (v.kind ?? 'treatment') === 'treatment';
      const [vr] = await db.insert(s.appointments).values({
        personId: row.id, ...v,
        ...(past ? { remindedDayBeforeAt: new Date(v.startsAt.getTime() - 18 * H), askedAttendanceAt: new Date(v.startsAt.getTime() + 2 * H) } : {}),
      }).returning({ id: s.appointments.id, startsAt: s.appointments.startsAt });
      inserted.push(vr);
    }
    for (const b of p.barriers ?? []) {
      const at = ago((b.daysAgo ?? 1) * DAY);
      await db.insert(s.barriers).values({
        orgId: org.id, personId: row.id, kind: b.kind, status: b.status, note: b.note ?? null, ownerId: row.caseManagerId ?? dana.id,
        createdAt: ago(((b.daysAgo ?? 1) + 2) * DAY), updatedAt: at, resolvedAt: b.status === 'resolved' ? at : null,
      });
    }
    // A referral for everyone who has a treatment visit, matching how it went, unless one was written out above.
    const firstTreatment = (p.visits ?? []).findIndex((v) => (v.kind ?? 'treatment') === 'treatment');
    let referral = p.referral;
    if (!referral && firstTreatment >= 0) {
      const v = p.visits![firstTreatment];
      referral = {
        provider: LIST.find((x) => x.name === v.provider) ?? P.stella,
        status: v.status === 'scheduled' ? 'intake_scheduled' : v.status === 'kept' ? 'intake_attended' : 'accepted', daysAgo: 2,
      };
    }
    if (referral) {
      const provider = (await db.select().from(s.providers).where(eq(s.providers.name, referral.provider.name)))[0];
      await db.insert(s.referrals).values({
        orgId: org.id, personId: row.id, providerId: provider?.id ?? null, providerName: referral.provider.name, status: referral.status,
        appointmentId: referral.status === 'intake_scheduled' ? inserted[firstTreatment]?.id ?? null : null, note: referral.note ?? null,
        createdBy: dana.id, createdAt: ago((referral.daysAgo + 3) * DAY), statusChangedAt: ago(referral.daysAgo * DAY),
      });
    }
    for (const n of p.notes ?? []) {
      await db.insert(s.personNotes).values({
        orgId: org.id, personId: row.id, body: n.body, source: n.ai ? 'ai' : 'staff', createdAt: n.at,
        authorId: ({ dana: dana.id, marcus: marcus.id, priya: priya.id })[n.by ?? 'dana'],
      });
    }
    for (const r of p.rides ?? []) {
      const visit = inserted[r.visitIndex ?? 0];
      await db.insert(s.rides).values({
        orgId: org.id, personId: row.id, appointmentId: visit?.id ?? null, kind: r.kind, status: r.status, createdAt: r.at,
        pickupPlace: r.pickupPlace ?? null, note: r.note ?? null, arrangedBy: dana.id,
        pickupAt: r.pickupMinutesBefore && visit ? new Date(visit.startsAt.getTime() - r.pickupMinutesBefore * 60_000) : null,
      });
    }
    for (const a of p.alerts ?? []) await db.insert(s.alerts).values({ orgId: org.id, personId: row.id, ...a });
    added++;
  }

  await sql.end();
  console.log(`Added ${added} demo people (${people.length - added} already there). Team: ${[dana, marcus, priya].map((m) => m.name).join(', ')}. ${LIST.length} real providers saved.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
