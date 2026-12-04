'use client';

import { Sparkles } from 'lucide-react';
import { useState, useTransition } from 'react';
import { aiCloseNote, aiNextSteps, aiSummary, aiWording, type AiResult } from './ai-actions';

const OFF = 'AI help is not turned on yet. A program manager adds the Anthropic key in the site settings.';
const PRIVACY = 'Suggestions only. Names, phone numbers and emails are never sent.';

function Result({ r }: { r: AiResult | null }) {
  if (!r) return null;
  if (r.error) return <p className="err" role="alert">{r.error}</p>;
  return null;
}

/** Suggested next steps on an alert screen. */
export function NextSteps({ alertId, enabled }: { alertId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt wide" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiNextSteps(alertId)))}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Thinking…' : 'Suggest next steps (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.steps && (
        <>
          <ul>{r.steps.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <p className="muted">{PRIVACY}</p>
        </>
      )}
    </div>
  );
}

const CHOICES = [
  'Called and reached them', 'Called, no answer', 'Left a voicemail', 'Texted them', 'Arranged a ride', 'Gave a bus pass',
  'Booked or moved a visit', 'Confirmed the visit with the provider', 'Gave them the crisis numbers', 'Referred to another service',
];

/** The note box on the close form, with an optional draft from what was ticked. Still saved by the form's own button. */
export function CloseNote({ alertId, enabled }: { alertId: number; enabled: boolean }) {
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [extra, setExtra] = useState('');
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const toggle = (c: string) => setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));
  return (
    <div>
      {enabled && (
        <details>
          <summary><Sparkles aria-hidden size={14} /> Draft the note for me (AI)</summary>
          <p className="muted">Tick what you did. Do not type names or numbers.</p>
          {CHOICES.map((c) => (
            <label key={c} className="check"><input type="checkbox" checked={picked.includes(c)} onChange={() => toggle(c)} /> {c}</label>
          ))}
          <label>Anything else (short)<input value={extra} maxLength={200} onChange={(e) => setExtra(e.target.value)} /></label>
          <p>
            <button
              type="button"
              className="alt small"
              disabled={busy}
              onClick={() => start(async () => {
                const r = await aiCloseNote(alertId, picked, extra);
                if (r.error) setError(r.error);
                else { setError(''); setNote(r.text ?? ''); }
              })}
            >{busy ? 'Writing…' : 'Write the note'}</button>
          </p>
          {error && <p className="err" role="alert">{error}</p>}
        </details>
      )}
      <label>What did you do? (no clinical details)
        <textarea name="action" rows={4} maxLength={500} required value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </div>
  );
}

/** A plain summary of a person on their page. */
export function PersonSummary({ personId, enabled }: { personId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiSummary(personId)))}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Reading…' : 'Summarize this person (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.text && (
        <>
          <p>{r.text}</p>
          <p className="muted">{PRIVACY} Made from visits, alerts and message counts only, not what was said.</p>
        </>
      )}
    </div>
  );
}

/** The editor for a text message, with a way to ask the AI for a rewrite that still has to pass the usual checks. */
export function AiWordingBox({ keyName, start, max, enabled }: { keyName: string; start: string; max: number; enabled: boolean }) {
  const [body, setBody] = useState(start);
  const [wish, setWish] = useState('');
  const [error, setError] = useState('');
  const [busy, go] = useTransition();
  return (
    <div>
      <label>
        Proposed wording
        <textarea name="body" rows={8} maxLength={max} value={body} onChange={(e) => setBody(e.target.value)} required />
        <span className="muted">{body.length} / {max} characters</span>
      </label>
      {enabled && (
        <details>
          <summary><Sparkles aria-hidden size={14} /> Suggest wording (AI)</summary>
          <label>What should change? (optional)
            <input value={wish} maxLength={200} placeholder="Shorter, warmer, simpler words…" onChange={(e) => setWish(e.target.value)} />
          </label>
          <p>
            <button
              type="button"
              className="alt small"
              disabled={busy}
              onClick={() => go(async () => {
                const r = await aiWording(keyName, body, wish);
                if (r.error) setError(r.error);
                else { setError(''); setBody(r.text ?? body); }
              })}
            >{busy ? 'Writing…' : 'Rewrite it'}</button>
          </p>
          <p className="muted">It fills the box above. Nothing is saved or sent until you press Save draft, and a program manager still has to approve it.</p>
          {error && <p className="err" role="alert">{error}</p>}
        </details>
      )}
    </div>
  );
}
