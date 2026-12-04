# Anchor

Texting and staff-alert tool that helps people leaving Cuyahoga County Jail reach their first treatment appointment. Built from the PRD dated Nov 19, 2026.

**Demo data only. Do not enter real client information.** Legal review and approved consent wording are required first (PRD NFR-4). A Supabase project that holds real health-related data also needs a signed business associate agreement (BAA) from Supabase.

## Stack
Next.js + React + TypeScript, Supabase (hosted PostgreSQL and staff sign-in), Drizzle ORM, Zod, Vitest. SMS goes through an interface (`src/lib/sms`). The MVP uses a mock provider and a phone simulator, so no Twilio account is needed.

## Run it
1. Create a Supabase project. Copy `.env.example` to `.env` and fill in:
   - `DATABASE_URL`: Transaction pooler connection string, port 6543. Used by the running app.
   - `DIRECT_URL`: Direct or Session connection string, port 5432. Used for migrations, seeding and tests.
   - `PLAN_SECRET`: any long random string. Signs plan links.
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Project Settings > API. Staff sign-in. Never use the secret key here.
2. Then:
```
npm install
npm run db:migrate    # creates tables and turns on row-level security
npm run db:seed       # demo organizations, staff records and one demo participant
npm run db:seed:demo  # about 60 invented people, with real Northeast Ohio providers and texts in the app's own wording (add -- --reset to redo it)
npm run dev           # http://localhost:3000, health check at /api/health
```

Checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

## Set up staff sign-in
In the Supabase dashboard:
1. **Turn off public sign-up:** Authentication > Sign In / Providers, switch off "Allow new users to sign up". Staff accounts are created by you only.
2. **Check app-based codes are on:** Authentication > Multi-Factor, "TOTP (app authenticator)" enabled.
3. **Create accounts:** Authentication > Users > Add user. Use a staff email (the demo records are `dana@demo.test` and `priya@demo.test`), set a strong password, and tick "Auto Confirm User".

Then link the accounts to staff records:
```
npm run staff -- link                                              # links accounts whose email matches a staff record
npm run staff -- add you@example.org "Your Name" program_manager   # or add a new staff record and link it
npm run staff -- list
```
Open `/login`. The first sign-in shows a QR code to scan with an authenticator app. A signed-in account with no linked staff record gets no access.

If someone loses their authenticator, delete their MFA factor in the Supabase dashboard (or delete and re-create the user, clear `staff.auth_user_id`, and link again).

## Staff screens
Program managers and admins can switch between **Staff view** and **Admin view** in the top bar. Staff view applies a case manager's permissions on the server, so it hides the manager pages and blocks manager actions until they switch back. Case managers have no switch.

| Page | Who | What |
|---|---|---|
| `/caseload` | all staff | Dashboard: alert counts, alert list (escalated at the top), today's visits, people |
| `/people` | all staff | Everyone, with search and status filters |
| `/alerts/[id]` | all staff | Alert queue, the person and recent activity; claim, record what you did, close |
| `/people/new` | all staff | Add a person with consent; texts them |
| `/people/[id]` | all staff | Tabs: overview, visits, texts, consent and privacy, settings |
| `/cards` | all staff | Sheet of eight release cards with a code that starts a text |
| `/outcomes` | program manager, admin | Counts only, 7, 30, 90 days or all time; print or save as PDF |
| `/templates` | all staff | Message library; program managers approve |
| `/privacy` | program manager, admin | Records waiting for removal, with a review panel |
| `/team` | program manager, admin | Staff list and audit log |

Search boxes filter in the browser, so names and phone numbers never appear in a web address. The staff look is in `src/app/(staff)/staff.css`; pages participants see use `src/app/globals.css` only.

## Plan page (no sign-in)
`/p/<signed link>` shows the next visit with directions, call, ride and help buttons, plus 911, 988 and 211. `/p/<signed link>/print` is the one-page printed plan (large print available). Links expire after 14 days and stop working if the person texts STOP. For a person with no phone, tick "no phone" when adding them, then print their plan from their record.

Set `BASE_URL` in `.env` to the public address when deployed. Without it, links point to `localhost` and will not open on a real phone.

## Timed alerts
No reply in 24 hours, a visit time passed by 2 hours, and escalation of alerts unclaimed for 1 staffed hour. Starting values are in `src/server/sweep.ts`; agree real ones with the pilot partner. They run:
- every 60 seconds inside a long-running server (`SWEEP_INTERVAL_SECONDS`, 0 turns it off);
- when an outside scheduler calls `/api/cron/sweep` with `Authorization: Bearer <CRON_SECRET>` (use this on serverless hosts such as Vercel);
- and whenever someone opens the caseload.

The sweep never sends texts.

## Automation
- **Visit reminders:** the day before and the same day. Phone calls get their own wording.
- **"Did you make it?"** two hours after an in-person visit. YES or NO records it as self-reported; staff can confirm or correct it. NO raises an alert and offers a time with a case manager. Staff are asked to record the outcome only after a day without an answer.
- **Assignment:** a new alert goes to the case manager with the fewest open alerts (only accounts that can sign in). It stays "not started" until someone says they are on it, and still escalates. Program managers can reassign.
- **Weekly check-ins:** one a week for the first four weeks after joining, only while staff are open and not within 12 hours of another message. Replies 2 or 3 raise a high-priority alert. An unanswered check-in raises nothing.
- **One-tap actions** on an alert (`src/server/quick-actions.ts`): bus pass or ride arranged and "no answer" also send an approved message; "no answer" keeps the alert open.
- **To-do list** on the dashboard, worked out from the records, and a **last 7 days** summary for managers.
- **After a missed visit:** the next morning (at least 18 hours later, within 3 days), a text or email offers a new time. Skipped when the person said they missed it themselves, another visit is booked, or staff are already working with them.
- **Emails to staff** (`src/server/staff-email.ts`): a high-priority alert goes to its owner, or to everyone who can sign in if it has none. Managers hear about alerts nobody started in an hour of staffed time. Each staffed morning, a count of what is on their list. No names or reasons, only links. Each person can turn them off on the dashboard.
- **May be slipping away:** people with no open alert who missed a visit with nothing booked, joined with no visit, or stopped answering. One tap offers a time by text, or sends "we tried to reach you" by email, never twice within 4 hours.
- **Priority:** fixed rules in `src/lib/priority.ts`.
- **Auto-close:** "No reply" closes when the person replies. Alerts the app closes are left out of response-time figures.

Automatic texts go only from the background scheduler (not from opening a page), at any hour (set `QUIET_HOURS=on` to keep them to 8 AM to 7 PM Cleveland time, which is advised before real use), and never to people who are stopped, paused or calls only. Rules are in `src/server/auto-texts.ts`.

## Message wording
`/templates` lists every text. Staff suggest new wording; it is used only after a program manager approves it, and every version is kept. Edits cannot remove safety numbers, reply words or links, or name care or the justice system. Staff-hours sentences are generated by the app and are not editable. Built-in wording is in use until approved, and shows as "not yet approved".

## Email for people with no phone
Staff add an email instead of a phone. The person gets an invitation and joins by pressing **Join** on the page behind its link; nothing else is sent before that. Visit updates, reminders and "Did you make it?" follow. They answer with buttons on that page; email replies are not read. Opening a link changes nothing, because some mail filters open links.

- Emails use the fixed subject "Your next step" and carry no names, addresses, provider names or visit types. Wording is in `src/server/email.ts` and is not editable on screen.
- Links expire after 14 days and stop working if the address changes.
- Sending: set `RESEND_API_KEY` (and `EMAIL_FROM` once you own a verified domain). Without a key, email is in practice mode and nothing is sent. Until then, Resend's test sender delivers only to the address on the Resend account.
- Links point to `BASE_URL`. While that is `localhost`, they open only on the computer running the app.
- Delivery is not tracked, so unanswered emails do not raise "no reply" alerts.
- Email addresses go beyond the PRD data list (NFR-2). Update it and include email in the legal review.

## Before release, barriers and referrals
- **Releases:** add a person before they are out, with the date they are due out. Nothing is texted or emailed until that day (no path can: the one place every text goes through refuses a held person, even a forced one). On the day the scheduler sends their first messages, starts their check-in clock and takes them off hold. "They are out now" does the same early. The **Releases** page lists who is due out in the next 3 weeks or out in the last 10 days, whether a first visit is booked, open barriers, and the case manager; people due out or out with no visit booked appear in the to-do list.
- **Barriers:** per person, ID, insurance, a phone, a way to get to appointments, housing, and other, each open, being worked on, done or not a problem, with a note and an owner. A visit missed for "no ride", "no ID" or "could not reach" opens the matching barrier by itself. They are on a person's **Barriers** tab and counted on the Releases page.
- **Referrals:** referred, accepted, waitlisted, intake scheduled, intake attended, still attending at 30 days, declined, lost. Booking a treatment visit starts or advances a referral, recording it kept or missed moves it on (a missed intake goes back to be rescheduled), and a month after intake with another kept visit it becomes "still attending". The **Referrals** page shows the funnel, each provider's results and openings (which staff update after they call), and every referral with a menu to move it by hand. Referrals waiting over 3 days appear in the to-do list.
- Notes on barriers and referrals are cleared when a person's data is removed; the kinds, statuses and counts stay.

## Rides
A person asks with RIDE (text), the "I need a ride" button on their plan page, or the email button. That raises a Ride needed alert. Staff close it with **Bus pass arranged** or **Ride arranged** (one tap, with optional pickup place, time and note), which logs it on **Rides**, texts the person that it is arranged, and closes the alert.
- **Rides page:** counts by month, a log (mark each done or cancelled), and the visits in the next 3 days that still need a ride, each with one-tap Bus pass and Ride buttons.
- **Needs a ride:** staff can tick it on any visit. Someone flagged, or who has missed a visit before for lack of a ride, is offered one up front in the day-before reminder ("Need a ride? Reply RIDE"). Those visits also appear in the to-do list.
- Pickup places and notes are for staff only. They are never put in a text, an email, a plan page or anything sent to the AI, and they are cleared when a person's data is removed (the count stays). A pickup address goes beyond the data list in PRD NFR-2, so update that requirement and include it in the legal review.

## The staff tour
Every staff page has a short guided tour (`src/app/(staff)/tour-steps.ts`). It starts the first time a page is opened in a browser, and the **Tour** button in the top bar plays it again. Whether a tour has been seen is kept in that browser only.

## Notes
Each person has a **Notes** tab: dated, signed entries, newest first, non-clinical, up to 1000 characters. The author or a program manager can remove one. A note drafted with AI help ("Tidy my jottings" or "Draft from recent activity") is marked **AI-assisted** and is only saved when staff press Save. Notes are deleted with the rest of a person's data, and included in the data export.

## AI help for staff
Off until `ANTHROPIC_API_KEY` is set (in Vercel, then redeploy). It only suggests; staff read, edit and decide, and it never sends anything to anyone.
- **Suggest next steps** on an alert, **draft the note** when closing one, **suggest wording** for a text message (it must still pass the usual wording checks, and a program manager still approves it), and a **plain summary** of a person.
- **Also:** **rank the open alerts** by urgency (Alerts page), **which approved reply fits** an alert, **suggest a provider** for a person, **suggest a case manager** (program managers), a **hand-off note**, a **weekly brief** and **patterns in kept and missed visits** (program managers; counts only), and a **Spanish preview** of a message (to read only: the app sends one wording to everyone).
- **Every suggestion can be acted on, by a person pressing a button.** Next steps can be saved as a note, sent as an approved reply (texts the person, after a confirmation), or move the follow-up to the next weekday at 10 AM, or open the visit form. A ranked alert can be started with one click. A suggested reply can be sent. A suggested provider fills in the visit form. A suggested case manager can be assigned. A summary or hand-off note can be saved as a note. The close note and message wording fill their boxes, and are saved with the form's own button. The weekly brief and patterns can be copied. The Spanish preview is for reading only. The AI can only choose among actions that already exist (`src/server/replies.ts`), and nothing happens until someone presses a button.
- **Privacy:** names, phone numbers, emails and links are removed before anything is sent (`src/server/ai.ts`, `scrub`). Texts a person wrote are never sent, only counts and dates, except "Which reply fits?", which sends their last message with names and numbers removed and says so on the button. Each use is written to the audit log with what it was for, not what was said. Limited to 40 uses an hour per staff member.
- Anything sent goes to Anthropic, so include it in the legal review and check Anthropic's data terms before real use. Demo data only until then.
- Model: `claude-opus-5-5` by default, with the server-side refusal fallback. `AI_MODEL` changes it.

## Keeping and removing data
Proposed periods from the PRD, **awaiting legal approval**: remove within 30 days of a request, or after 12 months without contact. Removing deletes the name, number, texts, notes, visit places and release date; counts and the audit log stay.
- Staff record a request on the person's page. Texts stop at once and upcoming visits are cancelled in Anchor, without a text. The request shows as overdue only after 30 days.
- Program managers download a copy of a person's data, and remove data, from the person's page or `/privacy`.
- Automatic removal is **off**. `RETENTION_AUTO=on` turns it on. It cannot be undone.

## Sign-up by text
START, then YES (consent), then "do other people use this phone?". A shared phone is offered texts or calls only before any plan link is sent. Then the person sees their visit, or books a time with a case manager.

## Wrong number
A message that says only "wrong number" or "wrong person" stops all texts. A record created by that number is deleted. A client added by staff keeps their record but loses the number and its texts, and staff get an alert. Only a keyed fingerprint of the number is kept, so it is not messaged or re-added unless its owner texts START.

## Database security
Row-level security is on for every table with no policies, so Supabase's public REST API cannot read or write any data. Only this app's server, connecting directly, can. Do not query tables from the browser with `supabase-js` without writing policies first.

## Tests
`npm test` runs about 19,800 tests in 24 files, in under five minutes. About 300 are written by hand and walk through the app's behavior against a real throwaway database. The rest are generated from tables, in `test/matrix`:
- **time** (12,500): whether staff are open at every quarter hour of three weeks, including both clock changes, and that a Cleveland clock time becomes the right moment for every hour of every day of 2026;
- **rules** (3,500): phone formats, alert urgency, removing names, numbers, emails and links before text goes to the AI, how the AI's answers are read, date ranges, spreadsheet formula safety, who may do what, and time limits;
- **messages** (2,000): every built-in text and email, and thousands of broken edits that the wording checks must refuse;
- **links** (1,200): signed links work for the right person, expire on day 14, and reject anything changed;
- **texting** (210): each kind of person sending each kind of message, including hostile input;
- **AI privacy** (36): a stand-in AI records everything it is sent, and nothing private may be in it.
Generated cases use a fixed random seed, so a failure is the same every time and names the exact case.

## Windows note
Run `npm test` from a terminal whose path uses an uppercase drive letter (`D:\...`). With a lowercase `d:\...` path, Vitest loads itself twice and every test fails with "failed to find the current suite".

## Layout
- `src/app`: pages. `(auth)` sign-in, `(staff)` staff screens, `p/` plan page, `sim/` phone simulator (development only)
- `src/server`: all logic, with no web code: texting, booking, staff actions, timed alerts, access rules
- `src/db`: schema, client, migrations runner, seed, staff linking. SQL migrations are in `drizzle/`
- `src/lib`: hours, time, phone, SMS and Supabase helpers
- `test`: Vitest tests. Database tests run in a temporary schema and delete it afterward

## Sprints
- **Sprint 0, foundation: done.**
- **Sprint 1, text flow: done.** START, consent, replies, STOP, 911/988/211, neutral wording, after-hours wording, booking a time with a case manager, unrecognized words.
- **Sprint 2, staff alert loop: done, pending a live sign-in check.** Staff sign-in with MFA, caseload and alerts, add person, visits, no-reply and missed-visit alerts, escalation, roles, org separation, audit log.
- **Sprint 3, plan page and outcomes: done.** Plan page buttons, printed plan, release cards with QR code, people with no phone, outcome counts.
- **Sprint 4, required gaps: done.** Shared-phone question, wrong-number handling, release date, background scheduler.
- **Sprint 5, wording and data removal: done.** Message library with approval (FR-36), data export and removal (FR-17, NFR-16).
- **Sprint 6, new staff look: done.** Sidebar, dashboard, people list, tabbed records, side-by-side screens, search and filters.
- **Sprint 7, less chasing: done.** Reminders, attendance question, alert assignment and priority, auto-close.
- **Sprint 8, email: done.** Join by email, visit updates and reminders, buttons instead of replies. Plan pages no longer show the visit type, and messages say "our team".
- **Sprint 9, faster follow-up: done.** Weekly check-ins, one-tap actions, daily to-do list, weekly manager summary.
- **Before any real pilot:** legal review (consent wording, privacy, retention periods), tested backups (NFR-13), incident response plan (NFR-17), accessibility check (NFR-5), real SMS vendor and carrier registration.
- **Sprint 10, staying ahead: done.** Staff emails, follow-up after a missed visit, "may be slipping away" list, outcomes date range, 12-week charts and spreadsheet download.
- Later, to be planned: suggested rewording, free-form staff messages, organization and program filters, editing an alert's due time, mark-as-done and keep-open.
- Later: visit reminders, resource search, Spanish templates, referral network.

## Known gaps
- Outcomes count the 7 days from the release date only when staff record it. Otherwise from the join date.
- Removing data also removes the release date, so that person's 7-day figure is then counted from the join date.
- The release date reveals that someone was in jail. It goes beyond the data list in PRD NFR-2, so update that requirement and include it in the legal review.
- Staff-added wrong numbers keep the client record. The PRD edge-case table says delete the record; confirm which is wanted.
- The release card code uses the `SMSTO:` format. Test it on real iPhone and Android cameras before printing in quantity.
