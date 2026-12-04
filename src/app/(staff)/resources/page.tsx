import { ExternalLink, Link2, Phone } from 'lucide-react';
import { requireStaff } from '@/server/session';
import { PageHead, Panel } from '../ui';

export const dynamic = 'force-dynamic';

type Item = { name: string; url: string; note: string };
type Group = { title: string; items: Item[] };

// Public sites caseworkers use again and again. Plain links only: nothing about a person is sent to any of them.
const GROUPS: Group[] = [
  {
    title: 'Finding and referring services',
    items: [
      { name: 'ReLink', url: 'https://needs.relink.org', note: 'Reentry resource guide for Cuyahoga County: treatment, support, basic needs, jobs.' },
      { name: 'Unite Us', url: 'https://app.uniteus.io', note: 'Sign in to send and track referrals to community services.' },
      { name: 'Cuyahoga County Office of Reentry', url: 'https://cuyahogacounty.gov/i-want-to-contact/office-of-reentry', note: 'County reentry programs and contacts.' },
      { name: '211 Ohio', url: 'https://www.211oh.org', note: 'Food, housing, utilities and other help by ZIP code. Dial 211.' },
      { name: 'FindTreatment.gov', url: 'https://findtreatment.gov', note: 'National treatment locator for mental health and substance use.' },
      { name: 'ADAMHS Board of Cuyahoga County', url: 'https://www.adamhscc.org', note: 'Local mental health and addiction services and funding.' },
    ],
  },
  {
    title: 'Coverage and benefits',
    items: [
      { name: 'Ohio Medicaid', url: 'https://medicaid.ohio.gov', note: 'Coverage information, and how to reactivate after release.' },
      { name: 'Ohio Benefits', url: 'https://benefits.ohio.gov', note: 'Apply for or check Medicaid, food assistance and cash help.' },
    ],
  },
  {
    title: 'ID and documents',
    items: [
      { name: 'Ohio BMV', url: 'https://www.bmv.ohio.gov', note: 'State ID and driver license.' },
      { name: 'Ohio birth certificates', url: 'https://odh.ohio.gov/know-our-programs/vital-statistics/', note: 'Vital Statistics, Ohio Department of Health.' },
      { name: 'Social Security card', url: 'https://www.ssa.gov/ssnumber/', note: 'Replace a lost card.' },
    ],
  },
  {
    title: 'Getting around and legal help',
    items: [
      { name: 'GCRTA (RTA)', url: 'https://www.riderta.com', note: 'Bus and rail routes and fares.' },
      { name: 'Ohio Legal Help', url: 'https://www.ohiolegalhelp.org', note: 'Free legal information and referrals, including record sealing.' },
    ],
  },
];

const PHONES = [
  { name: '988', number: '988', note: 'Suicide and crisis line, any hour.' },
  { name: 'Ohio CareLine', number: '1-800-720-9616', note: 'Emotional support and mental health help, any hour.' },
  { name: '211', number: '211', note: 'Local help finder.' },
];

export default async function ResourcesPage() {
  await requireStaff();
  return (
    <>
      <PageHead icon={Link2} title="Resources" sub="The sites you open every day, in one place. Links open in a new tab." />
      <div className="cols main-rail">
        <div className="stack">
          {GROUPS.map((g) => (
            <Panel key={g.title} icon={Link2} title={g.title}>
              <ul className="links">
                {g.items.map((i) => (
                  <li key={i.url}>
                    <a href={i.url} target="_blank" rel="noopener noreferrer"><b>{i.name}</b> <ExternalLink aria-hidden size={14} /></a>
                    <span className="muted">{i.note}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
        <div className="stack">
          <Panel icon={Phone} title="Phone numbers">
            <ul className="links">
              {PHONES.map((p) => (
                <li key={p.number}>
                  <a href={`tel:${p.number.replace(/-/g, '')}`}><b>{p.name}</b> {p.number !== p.name && <span>{p.number}</span>}</a>
                  <span className="muted">{p.note}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <p className="muted">Addresses change now and then. If a link stops working, tell an admin.</p>
        </div>
      </div>
    </>
  );
}
