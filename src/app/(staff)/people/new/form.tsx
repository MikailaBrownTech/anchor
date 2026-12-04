'use client';

import { useActionState } from 'react';
import { addPerson } from '../../actions';

export function AddPersonForm() {
  const [state, action, busy] = useActionState(addPerson, {});
  const v = state.values ?? {};
  return (
    // The key re-mounts the form after a problem, so the typed values come back.
    <form action={action} className="card" key={JSON.stringify(v)}>
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <label>Name or initials<input name="name" defaultValue={v.name} maxLength={80} required /></label>
      <label>Phone number<input name="phone" inputMode="tel" defaultValue={v.phone} /></label>
      <label>Email (only if they have no phone)<input name="email" type="email" defaultValue={v.email} maxLength={254} /></label>
      <p className="muted">They get an email asking them to join. Nothing else is sent until they press Join.</p>
      <label className="check"><input type="checkbox" name="noPhone" defaultChecked={v.noPhone === 'on'} /> This person has no phone or email (give them a printed plan)</label>
      <label className="check"><input type="checkbox" name="sharedPhone" defaultChecked={v.sharedPhone === 'on'} /> This phone is shared with others</label>
      <label className="check"><input type="checkbox" name="callsOnly" defaultChecked={v.callsOnly === 'on'} /> Calls only, no texts</label>
      <label>Backup contact (optional)<input name="backupContact" defaultValue={v.backupContact} maxLength={120} /></label>

      <label>Release date (optional)<input type="date" name="releasedOn" defaultValue={v.releasedOn} /></label>
      <p className="muted">Adding someone before they are out? Enter the date they are due out. Nothing is texted or emailed until that day, then their first messages go out.</p>

      <h2>First visit (optional)</h2>
      <p className="muted">Leave the date empty if none is booked. The person will be offered a time with a case manager (by text), or staff agree one (by email).</p>
      <label>Date and time (Cleveland)<input type="datetime-local" name="when" defaultValue={v.when} /></label>
      <label>Provider<input name="provider" defaultValue={v.provider} maxLength={120} /></label>
      <label>Place (address)<input name="place" defaultValue={v.place} maxLength={200} /></label>
      <label>Type<input name="type" defaultValue={v.type ?? 'Treatment intake'} maxLength={80} /></label>
      <label className="check"><input type="checkbox" name="confirmed" defaultChecked={v.confirmed === 'on'} /> Confirmed with the provider</label>

      <h2>Consent</h2>
      <label className="check"><input type="checkbox" name="consent" defaultChecked={v.consent === 'on'} /> The person agreed to join. I told them joining is optional.</label>
      <p><button disabled={busy}>Add person</button> <span className="muted">The first text or email is sent right away.</span></p>
    </form>
  );
}
