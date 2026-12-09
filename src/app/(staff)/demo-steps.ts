// The demo click-through: one story that moves across the app by itself, from adding someone before release to the
// numbers a program reports. A step may first go somewhere: to a fixed page, or to the first link on the current page
// that matches `follow` (so it opens a real alert and a real person from the demo data). A target that is missing is
// skipped quietly and the card shows in the middle of the screen.
import type { Step } from './tour-steps';

export type DemoStep = Step & {
  chapter: string;
  go?: { path: string } | { follow: string; fallback: string };
};

const PERSON = '.content a.btn[href^="/people/"]';

export const DEMO: DemoStep[] = [
  { chapter: 'Welcome', go: { path: '/caseload' }, title: 'Anchor in a few minutes', body: 'One person’s path through Anchor, from before release to their first visit, then what a program sees. It plays by itself: pause with Space, step with the arrow keys, and press Escape to end. Nothing here is changed.' },

  { chapter: '1. Before release', go: { path: '/people/new' }, target: '.content form', title: 'Add someone before they are out', body: 'A case manager adds a person with a phone number and a release date, even weeks ahead. Anchor holds every text until that day, so nobody is messaged while still inside.' },
  { chapter: '1. Before release', go: { path: '/release' }, target: '.tiles', title: 'The release pipeline', body: 'Who is due out this week, who has a first visit booked, and who has none. The first week after release decides a lot, so the gaps are shown in amber and red.' },
  { chapter: '1. Before release', target: '.content table', title: 'One row per person', body: 'Release date, first visit, open barriers, case manager, and whether texts are still held. Anyone with no visit booked also lands on the to-do list.' },

  { chapter: '2. The first texts', go: { path: '/cards' }, target: '.releasecard', title: 'The release card', body: 'Handed over on the way out: "Need a bed, food, or a ride? Text START." No app and no login. The person signs themself up, so a case manager spends no call on intake. The QR code opens the text with START ready to send.' },
  { chapter: '2. The first texts', go: { path: '/templates' }, target: '.content .card', title: 'Every message is approved wording', body: 'On release day the first text goes out by itself, in wording a manager approved. No names, no health details, always a way to STOP. The plan link in the welcome text has the visit, a ride button, and a Tonight box pointing to 211. Two days later comes one check-in question: 1 is okay, 2 is hard, 3 is help now. To play the person\'s side, open the Phone simulator (/sim) in another tab.' },

  { chapter: '3. When someone needs help', go: { path: '/caseload' }, target: '.tiles', title: 'Your day starts here', body: 'Open alerts, overdue ones, ones nobody has started, and people waiting to enroll. Click any number to jump to that list.' },
  { chapter: '3. When someone needs help', target: '.todo', title: 'A to-do list nobody types', body: 'Worked out from the records: rides to arrange, releases with no visit, referrals stuck waiting, people slipping away. An item disappears when the work behind it is done.' },
  { chapter: '3. When someone needs help', go: { path: '/alerts' }, target: '.content table', title: 'Alerts, most urgent first', body: 'A reply like "I need help" or a missed visit raises an alert with a priority, an owner and a follow-up time. Late ones are escalated.' },
  { chapter: '3. When someone needs help', go: { follow: '.content a[href^="/alerts/"]', fallback: '/alerts' }, target: '.cols.alertview', title: 'One alert, everything in view', body: 'The queue on the left, who it is and what happened in the middle, the activity and latest messages below. One tap claims it.' },
  { chapter: '3. When someone needs help', target: 'section.card.accent', title: 'Suggestions you carry out yourself', body: 'With AI help on, Anchor suggests a reply or next step and shows a button to do it. A person always presses the button. Names and numbers are removed before anything reaches the AI.' },

  { chapter: '4. The person', go: { follow: PERSON, fallback: '/people' }, target: '.profile', title: 'A person\'s page', body: 'Contact, case manager, next visit, release date and open barriers at the top. Open alerts show in a red bar beneath.' },
  { chapter: '4. The person', go: { follow: '.tabs a[href*="tab=texts"]', fallback: '/people' }, target: '.content section.card', title: 'Their side of the conversation', body: 'The same thread the person sees on their phone: the welcome, reminders, the check-ins and their replies. A reply of 2 or 3 to a check-in is what raises an alert.' },
  { chapter: '4. The person', target: '.tabs', title: 'Everything in tabs', body: 'Overview, visits, barriers, notes, texts, privacy and settings. The tabs stay put as you scroll.' },
  { chapter: '4. The person', go: { follow: '.tabs a[href*="tab=barriers"]', fallback: '/people' }, target: '.content section.card', title: 'What could get in the way', body: 'ID, insurance, a working phone, a ride, a place to stay. Each has a status and an owner. A visit missed for "no ride" opens the ride barrier on its own.' },
  { chapter: '4. The person', go: { follow: '.tabs a[href*="tab=visits"]', fallback: '/people' }, target: '.cols.main-rail', title: 'Visits, referrals and rides', body: 'Book the visit from a saved provider list, flag that a ride is needed, record whether it was kept, and track the referral from accepted to still attending at 30 days.' },
  { chapter: '4. The person', go: { follow: '.tabs a[href*="tab=notes"]', fallback: '/people' }, target: '.cols.two', title: 'Notes', body: 'Staff notes on each person, plus an optional AI draft you can edit and save. Notes stay non-clinical.' },

  { chapter: '5. The program', go: { path: '/rides' }, target: '.tiles', title: 'Rides and bus passes', body: 'What was arranged this month, with pickup details, and which upcoming visits still need one. The day-before reminder offers a ride up front.' },
  { chapter: '5. The program', go: { path: '/referrals' }, target: '.tiles', title: 'The referral pipeline', body: 'From referred to still attending a month later, with each provider\'s open slots. Booking and recording visits moves people along by themselves.' },
  { chapter: '5. The program', go: { path: '/providers' }, target: '.content .card', title: 'Providers and openings', body: 'Save each clinic once and pick it from a list. Update openings after a call, and Full shows when there are none.' },
  { chapter: '5. The program', go: { path: '/calendar' }, target: '.cal-month', title: 'The calendar', body: 'Month and week views of every visit and call. Click a day to see it listed beside the grid.' },
  { chapter: '5. The program', go: { path: '/outcomes' }, target: '.tiles', title: 'Outcomes, counts only', body: 'First treatment visit kept within 7 days, replies, alerts handled on time, and why visits were missed. No names. Download or print it for a funder.' },
  { chapter: '5. The program', go: { path: '/resources' }, target: '.cols.main-rail', title: 'Quick links', body: 'ReLink, Unite Us, Ohio Medicaid, ID and document sites, and crisis numbers, one click away.' },

  { chapter: 'The end', go: { path: '/caseload' }, title: 'That is Anchor', body: 'A text and email tool that helps people reach their first treatment appointment, and tells staff the moment someone needs a person. The tour button beside this one explains any single page.' },
];
