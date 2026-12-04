'use client';

import { useEffect, useState, type ReactNode } from 'react';

export type SavedProvider = { id: number; name: string; type: string; place: string; phone: string | null };
/** The most recent visit for this person, to copy from. `time` is HH:MM in Cleveland. */
export type LastVisit = { provider: string; type: string; place: string; phone: string | null; time: string } | null;

const ZONE = 'America/New_York';

/** Today's Cleveland date plus `days`, as YYYY-MM-DD. */
function clevelandDay(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = parts.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

const QUICK = [
  { label: 'Tomorrow 10 AM', days: 1, time: '10:00' },
  { label: 'Tomorrow 2 PM', days: 1, time: '14:00' },
  { label: 'In 2 days, 10 AM', days: 2, time: '10:00' },
  { label: 'Next week, 10 AM', days: 7, time: '10:00' },
];

const OTHER = 'other';

/**
 * Booking a visit by picking a saved provider and a quick time, with the typing kept for a provider that is new.
 * The form fields keep the names the server already reads, so nothing else changes.
 */
export function VisitForm({ action, providers, last, hidden, submit = 'Save and text the person', rideLikely = false }: {
  action: (formData: FormData) => void | Promise<void>;
  providers: SavedProvider[];
  last: LastVisit;
  hidden: ReactNode;
  submit?: string;
  /** They have missed a visit for lack of a ride, so the box starts ticked. */
  rideLikely?: boolean;
}) {
  const [kind, setKind] = useState('treatment');
  const [pick, setPick] = useState(providers.length ? '' : OTHER);
  const [provider, setProvider] = useState('');
  const [type, setType] = useState('Treatment intake');
  const [place, setPlace] = useState('');
  const [phone, setPhone] = useState('');
  const [when, setWhen] = useState('');

  // The "Use this provider" button on an AI suggestion picks it here.
  useEffect(() => {
    const pickFromSuggestion = (e: Event) => {
      const found = providers.find((x) => String(x.id) === String((e as CustomEvent).detail));
      if (!found) return;
      setKind('treatment');
      setPick(String(found.id));
      setProvider(found.name); setType(found.type); setPlace(found.place); setPhone(found.phone ?? '');
    };
    window.addEventListener('anchor:pick-provider', pickFromSuggestion);
    return () => window.removeEventListener('anchor:pick-provider', pickFromSuggestion);
  }, [providers]);

  const choose = (value: string) => {
    setPick(value);
    const saved = providers.find((p) => String(p.id) === value);
    if (saved) { setProvider(saved.name); setType(saved.type); setPlace(saved.place); setPhone(saved.phone ?? ''); }
  };
  const copyLast = () => {
    if (!last) return;
    setPick(OTHER);
    setProvider(last.provider); setType(last.type); setPlace(last.place); setPhone(last.phone ?? '');
    setWhen(`${clevelandDay(7)}T${last.time}`);
  };
  const isContact = kind === 'contact';
  const saved = !isContact && pick !== OTHER && pick !== '';
  const typing = isContact || pick === OTHER;

  return (
    <form action={action}>
      {hidden}
      {last && (
        <p><button type="button" className="alt wide" onClick={copyLast}>Same as the last visit, one week later</button></p>
      )}
      <label>What is it?
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="treatment">Treatment visit (counted in outcomes)</option>
          <option value="contact">Time with a case manager</option>
        </select>
      </label>

      <label>Date and time (Cleveland)
        <input type="datetime-local" name="when" value={when} onChange={(e) => setWhen(e.target.value)} required />
      </label>
      <p className="row" style={{ justifyContent: 'flex-start', gap: 6 }}>
        {QUICK.map((q) => (
          <button key={q.label} type="button" className="alt small" onClick={() => setWhen(`${clevelandDay(q.days)}T${q.time}`)}>{q.label}</button>
        ))}
      </p>

      {!isContact && providers.length > 0 && (
        <label>Provider
          <select value={pick} onChange={(e) => choose(e.target.value)} required>
            <option value="" disabled>Pick a saved provider…</option>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value={OTHER}>Someone else (type it in)</option>
          </select>
        </label>
      )}

      {saved && (
        <p className="muted">{type} at {place}{phone ? ` · ${phone}` : ''}</p>
      )}
      {/* Always sent, whether picked or typed, under the names the server reads. */}
      <input type="hidden" name="provider" value={saved ? provider : undefined} disabled={!saved} />
      <input type="hidden" name="type" value={saved ? type : undefined} disabled={!saved} />
      <input type="hidden" name="place" value={saved ? place : undefined} disabled={!saved} />
      <input type="hidden" name="providerPhone" value={saved ? phone : undefined} disabled={!saved} />

      {typing && (
        <>
          <label>{isContact ? 'Case manager' : 'Provider'}
            <input name="provider" value={provider} onChange={(e) => setProvider(e.target.value)} required />
          </label>
          <label>Type<input name="type" value={type} onChange={(e) => setType(e.target.value)} /></label>
          <label>Place (address)<input name="place" value={place} onChange={(e) => setPlace(e.target.value)} required /></label>
          <label>Provider phone<input name="providerPhone" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
          {!isContact && <label className="check"><input type="checkbox" name="saveProvider" defaultChecked /> Save this provider for next time</label>}
        </>
      )}

      <label className="check"><input type="checkbox" name="confirmed" /> Confirmed with the provider</label>
      <label className="check"><input type="checkbox" name="rideNeeded" defaultChecked={rideLikely} /> Needs a ride{rideLikely ? ' (they have missed a visit for lack of one)' : ''}</label>
      <p><button>{submit}</button></p>
    </form>
  );
}
