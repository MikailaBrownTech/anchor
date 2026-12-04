// The tour for each staff page. A step points at something on the page with a CSS selector. If that thing is not
// on the page (for example a manager-only button seen by a case manager), the step is quietly skipped. A step with
// no target is shown in the middle of the screen.
export type Step = { target?: string; title: string; body: string };
export type TourPage = { key: string; match: (path: string) => boolean; steps: Step[] };

const section = (n: number) => `.content > section.card:nth-of-type(${n})`;

export const TOUR_PAGES: TourPage[] = [
  {
    key: 'dashboard',
    match: (p) => p === '/caseload',
    steps: [
      { title: 'Your dashboard', body: 'This is where your day starts. It shows what needs doing, in order, so you do not have to hunt for it. This short tour takes about a minute.' },
      { target: '.sidenav', title: 'Move around here', body: 'Every page is in this menu. The red number on Alerts is how many alerts are open right now.' },
      { target: '.tiles', title: 'Four numbers to check first', body: 'Open alerts, overdue ones, ones nobody has started, and people waiting to enroll. Click a number to go to that list.' },
      { target: '.todo', title: 'Your to-do list', body: 'Worked out for you from the records: alerts to start, rides to arrange, people to check in on. Start at the top.' },
      { target: '#waiting', title: 'Waiting to enroll', body: 'People who joined or were added but have no treatment visit yet. Book their visit to get them enrolled and referred.' },
      { target: '#alerts', title: 'People who need attention', body: 'Everyone with an open alert, most urgent first. Open one to see what happened and what to do.' },
      { target: '.more', title: 'More, when you want it', body: 'These sections start closed to keep the page calm. Open them for people who may be slipping away, the last 7 days, and your email settings.' },
      { target: '.topbar .viewswitch', title: 'Staff view and Admin view', body: 'Program managers can switch to see the app the way a case manager sees it. Switch back any time.' },
      { title: 'That is the dashboard', body: 'Press the Tour button at the top any time to see this again. Each page has its own short tour.' },
    ],
  },
  {
    key: 'mine',
    match: (p) => p === '/mine',
    steps: [
      { title: 'My caseload', body: 'Only your own work: the alerts assigned to you and the people you are responsible for.' },
      { target: section(1), title: 'My alerts', body: 'Alerts that belong to you. If it is empty, new alerts are given to the case manager with the fewest people and open alerts.' },
      { target: section(2), title: 'My people', body: 'Everyone you are assigned to, with any open alerts and their next visit. A program manager can change who a person is assigned to.' },
    ],
  },
  {
    key: 'alerts',
    match: (p) => p === '/alerts',
    steps: [
      { title: 'Alerts', body: 'Every open alert in one place. An alert means someone may need help getting to their next step.' },
      { target: section(1), title: 'Who first?', body: 'If AI help is turned on, this ranks the alerts so you know where to start. It only suggests. You decide.' },
      { target: '.search', title: 'Search', body: 'Type a name, a phone number or the kind of alert. Searching happens on your screen, so names are never put in the web address.' },
      { target: '.chips', title: 'Filters', body: 'Show just yours, unassigned ones, high priority, not yet started, or overdue.' },
      { target: 'table', title: 'The list', body: 'Priority, what happened, who owns it and when to follow up by. Press Open to work on one.' },
    ],
  },
  {
    key: 'alert',
    match: (p) => /^\/alerts\/\d+$/.test(p),
    steps: [
      { title: 'Working an alert', body: 'This is where you deal with one alert from start to finish.' },
      { target: '.queue', title: 'Other open alerts', body: 'Jump to the next one without going back to the list.' },
      { target: '.pagehead', title: 'What kind, and how urgent', body: 'The alert type, its status, its priority, and tags such as overdue or escalated.' },
      { target: '.tiles', title: 'Owner and follow-up time', body: 'Who is on it, when to follow up by, and whether it has been escalated to managers.' },
      { target: 'section.card.accent', title: 'Resolve it here', body: 'Press "I am on it" so others know. Use one-tap buttons for the common endings, such as a ride arranged or no answer. Or write what you did and close it. You can also change the follow-up time, reassign it, or book a visit without leaving.' },
    ],
  },
  {
    key: 'release',
    match: (p) => p === '/release',
    steps: [
      { title: 'Releases', body: 'The first week after release decides a lot. This page shows who is due out, who just got out, and whether their first visit is booked.' },
      { target: '.tiles', title: 'Four numbers to watch', body: 'People due out in the next 7 days, how many already have a visit booked, how many do not, and people who are out with no visit booked. The last one is the urgent one.' },
      { target: '.search', title: 'Find someone', body: 'Search by name or case manager. Searching happens on your screen, so names never go in the web address.' },
      { target: '.chips', title: 'Filters', body: 'Show only people due out, people who are out, people with no visit booked, people whose texts are held, or people with barriers.' },
      { target: 'table', title: 'Held until release', body: 'Someone added before release is not texted or emailed until their release date. Then their first messages go out by themselves. If they get out early, press "They are out now".' },
    ],
  },
  {
    key: 'referrals',
    match: (p) => p === '/referrals',
    steps: [
      { title: 'Referrals', body: 'Following each person from "referred" to "still going a month later", so a referral never just disappears.' },
      { target: '.tiles', title: 'The funnel', body: 'How many were referred, got an intake booked, attended it, and were still attending after 30 days. The percentages show where people are dropping off.' },
      { target: section(2), title: 'Providers', body: 'How each provider is doing, and how many openings they have. Update openings after you call; a provider with none shows as Full.' },
      { target: 'table', title: 'It moves itself, and you can move it', body: 'Booking a treatment visit moves a referral to "intake scheduled", and recording it kept moves it on. Use the menu for steps the app cannot see: accepted, waitlisted, declined.' },
      { target: '.chips', title: 'Stuck referrals', body: 'Filter to referrals waiting more than 3 days for a next step. These also appear in your to-do list.' },
    ],
  },
  {
    key: 'enrollment',
    match: (p) => p === '/enrollment',
    steps: [
      { title: 'Enrollment', body: 'People who have joined or been added but have no treatment visit yet. Getting them a visit is what enrolls and refers them.' },
      { target: '.tiles', title: 'Where everyone is', body: 'Booked a call or visit with a case manager, choosing a time, no time chosen yet, or has not said YES yet.' },
      { target: '.chips', title: 'Filter by stage', body: 'Focus on the people who need you most, such as those with no time chosen.' },
      { target: 'table', title: 'Book their visit', body: 'Each row shows what they asked for. Press "Book visit" to open their visits tab and book a treatment visit.' },
    ],
  },
  {
    key: 'at-risk',
    match: (p) => p === '/at-risk',
    steps: [
      { title: 'May be slipping away', body: 'People with no open alert but no next step either: a missed visit with nothing booked, joined with no visit, or not answering. Worked out from the records.' },
      { target: '.tiles', title: 'Why they are here', body: 'How many people fall under each reason. Someone can be listed for more than one.' },
      { target: '.chips', title: 'Filter', body: 'Show only your caseload, or one reason at a time.' },
      { target: 'table', title: 'Act from the row', body: 'Offer a time by text in one tap, book a visit, or close the case if they have moved on. A person leaves this list as soon as a next step is in place.' },
    ],
  },
  {
    key: 'rides',
    match: (p) => p === '/rides',
    steps: [
      { title: 'Rides', body: 'Bus passes and rides, and the visits that still need one.' },
      { target: '.tiles', title: 'This month at a glance', body: 'How many bus passes and rides you have arranged, and how many visits still need one.' },
      { target: section(1), title: 'Visits that need a ride', body: 'Visits in the next 3 days that are marked as needing a ride, or where the person missed before for lack of one. Press Bus pass or Ride and they are texted that it is arranged.' },
      { target: '.cols.two > section:nth-of-type(1)', title: 'The rides log', body: 'Every ride and bus pass, with pickup details. Mark each one done or cancelled.' },
      { target: '.cols.two > section:nth-of-type(2)', title: 'By month', body: 'Counts for each month, for reports and planning. Pickup places are for staff only and are never texted.' },
    ],
  },
  {
    key: 'calendar',
    match: (p) => p === '/calendar',
    steps: [
      { title: 'Calendar', body: 'Every visit and phone call on a calendar, so you can see the day, the week and who is free.' },
      { target: '.pagehead .actions', title: 'Month or week', body: 'Switch views, and move to earlier or later. "Today" brings you back.' },
      { target: '.cal-legend', title: 'What the colors mean', body: 'Blue is a treatment visit, teal is time with a case manager, green was kept, red was missed.' },
      { target: '.cal-month, .cal-week', title: 'Click to look closer', body: 'Click a day to see everything on it. Click a name to open that person.' },
    ],
  },
  {
    key: 'people',
    match: (p) => p === '/people',
    steps: [
      { title: 'Everyone', body: 'Everyone in the program who has not stopped or withdrawn.' },
      { target: '.search', title: 'Search', body: 'By name, phone, email or case manager. It happens on your screen, so nothing personal goes in the web address.' },
      { target: '.chips', title: 'Filters', body: 'People waiting to enroll, ones with open alerts, active, paused or unreachable.' },
      { target: 'table', title: 'Open a person', body: 'See their case manager, contact, next visit and status. Click a name for their full record.' },
      { target: '.pagehead .actions a', title: 'Add someone', body: 'Add a person with their consent. They are texted (or emailed) straight away.' },
    ],
  },
  {
    key: 'new-person',
    match: (p) => p === '/people/new',
    steps: [
      { title: 'Add a person', body: 'Joining is optional, so you record their consent first. Then they get the first text or email.' },
      { target: 'input[name="consent"]', title: 'Consent comes first', body: 'The person must agree to join. You cannot add them without it.' },
      { target: 'input[name="phone"]', title: 'Phone or email', body: 'Use a phone number for texts. For someone with no phone, tick "no phone" and add an email instead, or print their plan.' },
      { target: 'input[name="when"]', title: 'A first visit, if you have one', body: 'Optional. If you add a visit, they are told the time in their first text.' },
    ],
  },
  {
    key: 'person',
    match: (p) => /^\/people\/\d+$/.test(p),
    steps: [
      { title: 'A person\'s record', body: 'Everything about one person in one place.' },
      { target: '.profile', title: 'Who they are', body: 'Contact, case manager, next visit and when they joined. You can print their plan or book a visit from here.' },
      { target: '.banner', title: 'Open alerts', body: 'If they have any, they are listed here. Press one to work on it.' },
      { target: '.tabs', title: 'Seven tabs', body: 'Overview, Visits (book, change or record outcomes, and track referrals), Barriers (ID, insurance, phone, transport, housing), Notes (dated, signed entries, with an optional AI draft), Messages (every text and email), Consent and privacy, and Settings.' },
      { target: '.content > .cols', title: 'The overview', body: 'A summary, the facts, their plan and recent activity. If AI help is on, you can ask for a summary or a hand-off note.' },
    ],
  },
  {
    key: 'providers',
    match: (p) => p === '/providers',
    steps: [
      { title: 'Providers', body: 'The clinics and programs you send people to. Save each once, then booking a visit is just a pick from a list.' },
      { target: section(1), title: 'Your saved providers', body: 'Edit one to correct an address or phone. Program managers can remove one. Visits already booked keep the details they were booked with.' },
      { target: section(2), title: 'Add or update', body: 'Using a name that is already saved updates it. Check phone numbers and addresses before relying on them.' },
    ],
  },
  {
    key: 'cards',
    match: (p) => p === '/cards',
    steps: [
      { title: 'Release cards', body: 'Cards to hand out. Each has a code that starts a text with one scan.' },
      { target: '.content .card', title: 'Print the sheet', body: 'A sheet of eight cards. Test the code with a phone camera before printing a lot of them.' },
    ],
  },
  {
    key: 'templates',
    match: (p) => p === '/templates',
    steps: [
      { title: 'Text messages', body: 'Every message the app can send, in one library. You can suggest better wording, and a program manager approves it.' },
      { target: section(1), title: 'The message list', body: 'Pick one to see how it reads. A tag shows whether the wording is approved or waiting.' },
      { target: 'textarea[name="body"]', title: 'Suggest new wording', body: 'Edit here and save a draft. The app protects safety numbers and reply words, and will not let a message name care or the justice system.' },
      { target: 'summary', title: 'AI help', body: 'If it is on, you can ask for plainer, shorter or warmer wording, or a Spanish preview to read only. Nothing is saved or sent until you save a draft.' },
    ],
  },
  {
    key: 'outcomes',
    match: (p) => p === '/outcomes',
    steps: [
      { title: 'Outcomes', body: 'Counts for funders and for planning. No names appear here.' },
      { target: '.pagehead .actions', title: 'Choose the period', body: 'Seven days, 30, 90, all time, or your own dates. You can print or save a PDF.' },
      { target: '.tiles', title: 'The headline numbers', body: 'The share of people who kept a first visit within 7 days, and how quickly staff responded.' },
      { target: '.weekbars', title: 'The last 12 weeks', body: 'How many people joined, and how many visits were kept and missed, week by week.' },
      { target: '.info', title: 'Read with care', body: 'This box says what the numbers can and cannot tell you. It is worth reading before you share them.' },
    ],
  },
  {
    key: 'privacy',
    match: (p) => p === '/privacy',
    steps: [
      { title: 'Data removal', body: 'People can ask for their information to be removed. This is where managers handle that.' },
      { target: '.content .card', title: 'Requests waiting', body: 'Removing deletes the name, number, texts, notes and visit places. Counts and the audit log stay. It cannot be undone.' },
    ],
  },
  {
    key: 'team',
    match: (p) => p === '/team',
    steps: [
      { title: 'Team and audit', body: 'Who is on staff, and a record of what has been viewed and changed.' },
      { target: section(1), title: 'Your team', body: 'Names, roles and whether each person can sign in yet.' },
      { target: section(2), title: 'The audit log', body: 'Every view and change is recorded, with who and when. It never shows what was said.' },
    ],
  },
];

export const pageFor = (path: string): TourPage | null => TOUR_PAGES.find((p) => p.match(path)) ?? null;
