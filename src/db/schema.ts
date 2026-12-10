// Sprint 0 data model. Holds only what NFR-2 allows: name or initials, phone, appointment details,
// replies and non-clinical notes. There are deliberately no diagnosis or treatment-record fields.
import { pgTable, serial, integer, text, boolean, timestamp, pgEnum, index, uniqueIndex, jsonb, date } from 'drizzle-orm/pg-core';
import type { Hours } from '@/lib/hours';

export const staffRole = pgEnum('staff_role', ['case_manager', 'program_manager', 'admin']);
export const personStatus = pgEnum('person_status', ['pending', 'active', 'paused', 'stopped', 'unreachable', 'closed']);
/** People Anchor no longer works with: they texted STOP, or staff closed their case. Neither is messaged or listed. */
export const GONE_STATUSES: ('stopped' | 'closed')[] = ['stopped', 'closed'];
export const consentKind = pgEnum('consent_kind', ['grant', 'withdraw']);
export const apptStatus = pgEnum('appt_status', ['scheduled', 'kept', 'missed', 'cancelled']);
export const msgDirection = pgEnum('msg_direction', ['in', 'out']);
export const alertStatus = pgEnum('alert_status', ['open', 'claimed', 'closed']);
// US-10: fixed list of reasons a visit was missed
export const failureReason = pgEnum('failure_reason', ['no ride', 'no ID', 'program full', 'could not reach', 'other']);

const at = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const orgs = pgTable('orgs', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  smsNumber: text('sms_number').unique(),
  staffHours: text('staff_hours').notNull().default('Mon-Fri 9am-5pm'), // plain-text fallback if `hours` is not set
  hours: jsonb('hours').$type<Hours>(), // structured staffed hours in Cleveland time; drives after-hours wording
  helpPhone: text('help_phone'),
  address: text('address'), // shown on the plan page for in-person visits, never in a text (neutral wording)
  slotMinutes: integer('slot_minutes').notNull().default(30), // length of a case-manager contact slot
  slotCapacity: integer('slot_capacity').notNull().default(1), // case workers who can take a slot at once
  slotLeadMinutes: integer('slot_lead_minutes').notNull().default(60), // earliest slot is this far from now
});

export const staff = pgTable('staff', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id').notNull().references(() => orgs.id),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  role: staffRole('role').notNull(),
  authUserId: text('auth_user_id').unique(), // Supabase Auth user id. Null until linked; unlinked staff cannot sign in.
  notifyEmail: boolean('notify_email').notNull().default(true), // emails about urgent alerts and a morning summary
  lastDigestOn: text('last_digest_on'), // Cleveland date of the last morning summary, so it goes once a day
  createdAt: at('created_at'),
});

export const people = pgTable(
  'people',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id), // FR-33: every record belongs to one org
    name: text('name').notNull(),
    phone: text('phone'), // 10 digits, or null for a person with no phone (US-5: email, printed plan or helper link)
    email: text('email'), // used only when there is no phone
    status: personStatus('status').notNull().default('pending'),
    sharedPhone: boolean('shared_phone').notNull().default(false),
    callsOnly: boolean('calls_only').notNull().default(false),
    backupContact: text('backup_contact'),
    notes: text('notes').notNull().default(''), // non-clinical only
    missedReplies: integer('missed_replies').notNull().default(0),
    checkInsSent: integer('check_ins_sent').notNull().default(0), // the highest week already checked in on
    lastCheckInAt: timestamp('last_check_in_at', { withTimezone: true }), // cleared once answered
    // Release date from jail, entered by staff. Used only to measure "first visit within 7 days of release".
    releasedOn: date('released_on'),
    deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }), // remove within 30 days
    anonymizedAt: timestamp('anonymized_at', { withTimezone: true }), // personal data removed; only counts remain
    // Where the person is in a text conversation that needs more than one reply:
    // null, 'awaiting_name', 'awaiting_need', 'awaiting_shared', 'awaiting_contact_pref' (sign-up questions), 'awaiting_mode' or 'awaiting_slot' (booking),
    // or 'awaiting_attendance' (asked whether they made it to a visit).
    chatState: text('chat_state'),
    chatData: jsonb('chat_data').$type<{ mode?: 'phone' | 'visit'; slots?: string[]; visitId?: number; nameTries?: number; askNeed?: boolean }>(),
    createdAt: at('created_at'),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    // The case manager responsible for this person. Set automatically (whoever has the fewest people) and changeable by a program manager.
    caseManagerId: integer('case_manager_id').references(() => staff.id),
    // Added before release: nothing is texted or emailed until the release date, then the first messages go out and this clears.
    releaseHold: boolean('release_hold').notNull().default(false),
    // A case staff closed (moved away, finished, no longer wants help). Texts stop and the person leaves every list; it can be reopened.
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedById: integer('closed_by_id').references(() => staff.id),
    closeReason: text('close_reason'),
    closeNote: text('close_note'),
  },
  (t) => [index('people_org_idx').on(t.orgId), uniqueIndex('people_org_phone_idx').on(t.orgId, t.phone), uniqueIndex('people_org_email_idx').on(t.orgId, t.email)],
);

/** Numbers reported as wrong. Holds a keyed fingerprint only (see src/server/suppression.ts). */
export const suppressedNumbers = pgTable('suppressed_numbers', {
  phoneHash: text('phone_hash').primaryKey(),
  at: at('at'),
});

export const consents = pgTable('consents', {
  id: serial('id').primaryKey(),
  personId: integer('person_id').notNull().references(() => people.id),
  kind: consentKind('kind').notNull(),
  wordingVersion: text('wording_version').notNull(), // FR-34
  recordedBy: text('recorded_by').notNull(),
  at: at('at'),
});

export const appointments = pgTable('appointments', {
  id: serial('id').primaryKey(),
  personId: integer('person_id').notNull().references(() => people.id),
  provider: text('provider').notNull(),
  type: text('type').notNull().default('Treatment intake'),
  // 'treatment' is the visit that outcomes count. 'contact' is time with a case manager, which uses staff capacity.
  kind: text('kind').notNull().default('treatment'),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  place: text('place').notNull(),
  providerPhone: text('provider_phone'),
  confirmed: boolean('confirmed').notNull().default(false), // FR-31
  status: apptStatus('status').notNull().default('scheduled'),
  missedReason: failureReason('missed_reason'),
  sweptAt: timestamp('swept_at', { withTimezone: true }), // set once the 'record the outcome' alert has been raised
  // Set when an automatic text was handled, so it is never sent twice.
  remindedDayBeforeAt: timestamp('reminded_day_before_at', { withTimezone: true }),
  remindedTodayAt: timestamp('reminded_today_at', { withTimezone: true }),
  askedAttendanceAt: timestamp('asked_attendance_at', { withTimezone: true }),
  selfReported: boolean('self_reported').notNull().default(false), // kept or missed by the person's own reply, not checked by staff
  followedUpAt: timestamp('followed_up_at', { withTimezone: true }), // set once the "we missed you" message was handled
  rideNeeded: boolean('ride_needed').notNull().default(false), // staff expect this person will need a ride to get here
});

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    personId: integer('person_id').references(() => people.id),
    channel: text('channel').notNull().default('sms'), // 'sms' or 'email'
    phone: text('phone'), // set for texts
    email: text('email'), // set for emails
    direction: msgDirection('direction').notNull(),
    kind: text('kind').notNull().default('other'),
    body: text('body').notNull(),
    status: text('status').notNull().default('sent'),
    sweptAt: timestamp('swept_at', { withTimezone: true }), // set once checked for a missing reply
    at: at('at'),
  },
  (t) => [index('messages_person_idx').on(t.personId)],
);

export const alerts = pgTable(
  'alerts',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    personId: integer('person_id').notNull().references(() => people.id),
    kind: text('kind').notNull(),
    reason: text('reason').notNull(),
    status: alertStatus('status').notNull().default('open'),
    ownerId: integer('owner_id').references(() => staff.id),
    escalated: boolean('escalated').notNull().default(false),
    afterHours: boolean('after_hours').notNull().default(false), // arrived while staff were closed
    dueAt: timestamp('due_at', { withTimezone: true }), // end of the current or next staffed window
    action: text('action'),
    failureReason: failureReason('failure_reason'),
    createdAt: at('created_at'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    autoClosed: boolean('auto_closed').notNull().default(false), // closed by the app, so not counted as staff response
    notifiedAt: timestamp('notified_at', { withTimezone: true }), // staff were emailed that this alert is urgent
    escalationNotifiedAt: timestamp('escalation_notified_at', { withTimezone: true }), // managers were emailed that it sat unstarted
  },
  (t) => [index('alerts_org_status_idx').on(t.orgId, t.status)],
);

export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  at: at('at'),
  staffId: integer('staff_id').references(() => staff.id),
  orgId: integer('org_id').references(() => orgs.id),
  personId: integer('person_id'),
  action: text('action').notNull(),
  detail: text('detail'),
});

/** An organization's own wording for a text message, with history (FR-36). Built-in wording is in code. */
export const messageTemplates = pgTable(
  'message_templates',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    key: text('key').notNull(),
    version: integer('version').notNull(),
    body: text('body').notNull(),
    status: text('status').notNull().default('draft'), // 'draft', 'approved' or 'retired'
    createdBy: integer('created_by').notNull().references(() => staff.id),
    createdAt: at('created_at'),
    approvedBy: integer('approved_by').references(() => staff.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('message_templates_version_idx').on(t.orgId, t.key, t.version)],
);

/** A clinic or program an organization sends people to, saved once so visits can be booked by picking it. */
export const providers = pgTable(
  'providers',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    name: text('name').notNull(),
    type: text('type').notNull().default('Treatment intake'), // the usual kind of visit there
    place: text('place').notNull(), // address
    phone: text('phone'),
    openings: integer('openings'), // how many new people they can take now, as last checked. Null if not known.
    openingsCheckedAt: timestamp('openings_checked_at', { withTimezone: true }),
    createdAt: at('created_at'),
  },
  (t) => [uniqueIndex('providers_org_name_idx').on(t.orgId, t.name)],
);

/** A bus pass or ride arranged for a person, so rides can be counted and nothing is arranged twice. */
export const rides = pgTable(
  'rides',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    personId: integer('person_id').notNull().references(() => people.id),
    appointmentId: integer('appointment_id').references(() => appointments.id),
    alertId: integer('alert_id').references(() => alerts.id),
    kind: text('kind').notNull(), // 'bus_pass' or 'ride'
    status: text('status').notNull().default('arranged'), // 'arranged', 'done' or 'cancelled'
    pickupPlace: text('pickup_place'), // optional, staff only; never put in a text or sent to the AI
    pickupAt: timestamp('pickup_at', { withTimezone: true }),
    note: text('note'), // non-clinical
    arrangedBy: integer('arranged_by').references(() => staff.id),
    createdAt: at('created_at'),
  },
  (t) => [index('rides_org_idx').on(t.orgId, t.createdAt)],
);

/** A dated note staff keep about a person. Non-clinical. Some are drafted with AI help and say so. */
export const personNotes = pgTable(
  'person_notes',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    personId: integer('person_id').notNull().references(() => people.id),
    authorId: integer('author_id').references(() => staff.id),
    body: text('body').notNull(),
    source: text('source').notNull().default('staff'), // 'staff', or 'ai' when an AI draft was used
    createdAt: at('created_at'),
  },
  (t) => [index('person_notes_person_idx').on(t.personId, t.createdAt)],
);

/** Things that can stop someone reaching their first visit: ID, insurance, a phone, a way to get there, a place to stay. */
export const barriers = pgTable(
  'barriers',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    personId: integer('person_id').notNull().references(() => people.id),
    kind: text('kind').notNull(), // 'id', 'insurance', 'phone', 'transport', 'housing', 'other'
    status: text('status').notNull().default('open'), // 'open', 'in_progress', 'resolved' or 'not_needed'
    note: text('note'), // non-clinical
    ownerId: integer('owner_id').references(() => staff.id),
    createdAt: at('created_at'),
    updatedAt: at('updated_at'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('barriers_person_kind_idx').on(t.personId, t.kind)],
);

/** One referral to a provider, from "referred" to still attending a month later. */
export const referrals = pgTable(
  'referrals',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    personId: integer('person_id').notNull().references(() => people.id),
    providerId: integer('provider_id').references(() => providers.id),
    providerName: text('provider_name').notNull(), // kept as written, so it still reads right if the provider is later removed
    // 'referred', 'accepted', 'waitlisted', 'intake_scheduled', 'intake_attended', 'engaged', 'declined' or 'lost'
    status: text('status').notNull().default('referred'),
    appointmentId: integer('appointment_id').references(() => appointments.id),
    note: text('note'),
    createdBy: integer('created_by').references(() => staff.id),
    createdAt: at('created_at'),
    statusChangedAt: at('status_changed_at'),
  },
  (t) => [index('referrals_org_status_idx').on(t.orgId, t.status), index('referrals_person_idx').on(t.personId)],
);

/** Short bulletin posts caseworkers add for participants: a food pantry, a job fair, a clothing closet. Shown on a public page per organization. */
export const bulletinItems = pgTable(
  'bulletin_items',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id').notNull().references(() => orgs.id),
    title: text('title').notNull(),
    category: text('category').notNull(),
    area: text('area').notNull().default('Anywhere'),
    details: text('details').notNull().default(''),
    place: text('place'),
    hours: text('hours'),
    phone: text('phone'),
    url: text('url'),
    expiresOn: date('expires_on'), // hidden after this day, so old events drop off by themselves
    createdBy: integer('created_by').references(() => staff.id),
    createdAt: at('created_at'),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [index('bulletin_items_org_idx').on(t.orgId, t.removedAt)],
);
