// Cuyahoga County help that is always on the resources page, whether or not staff have added posts.
// Numbers and addresses come from county and nonprofit pages (checked Dec 2026). Hours change, so the page says to call first.
// Staff: re-check these once a quarter, and use the Local bulletin for anything that changes week to week.
export type CountyItem = { name: string; phone: string; note: string; url?: string };
export type CountyGroup = { title: string; items: CountyItem[] };

export const COUNTY_GROUPS: CountyGroup[] = [
  {
    title: 'A place to sleep',
    items: [
      { name: 'Coordinated Intake (emergency shelter)', phone: '216-674-6700', note: 'County line that places people in shelter. Weekdays about 8 am to 8 pm. After hours and weekends, call 211.', url: 'https://hhs.cuyahogacounty.gov/resources-data/resources/emergency-shelters' },
      { name: 'Youth under 25: Bellfaire hotline', phone: '216-570-8010', note: 'Homeless and missing youth, any hour.' },
      { name: 'Domestic violence: 216-391-HELP', phone: '216-391-4357', note: 'Safe shelter and a hotline, any hour.' },
    ],
  },
  {
    title: 'Food',
    items: [
      { name: 'Greater Cleveland Food Bank Help Center', phone: '216-738-2067', note: 'Finds a pantry or hot meal near you and helps apply for food benefits. Toll-free 855-738-2067.', url: 'https://www.greaterclevelandfoodbank.org/get-help/find-food' },
    ],
  },
  {
    title: 'Coming home',
    items: [
      { name: 'Cuyahoga County Office of Reentry', phone: '216-698-3437', note: '4261 Fulton Parkway, Cleveland. Reentry services and clothing after release. They return calls within 2 days.', url: 'https://cuyahogacounty.gov/i-want-to-contact/office-of-reentry' },
      { name: 'Benefits: food, Medicaid, cash help', phone: '844-640-6446', note: 'Ohio benefits phone line, weekdays 8 am to 4 pm. Or apply at benefits.ohio.gov.', url: 'https://benefits.ohio.gov' },
    ],
  },
  {
    title: 'Crisis, any hour',
    items: [
      { name: '988 Suicide and Crisis Lifeline', phone: '988', note: 'Call or text.' },
      { name: 'Mobile crisis and mental health hotline', phone: '216-623-6888', note: 'Cuyahoga County crisis line.' },
      { name: '211', phone: '211', note: 'Help finder for shelter, food, rides and more. Say you were just released.' },
    ],
  },
];
