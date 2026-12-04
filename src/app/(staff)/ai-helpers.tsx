'use client';

import { Sparkles } from 'lucide-react';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import {
  aiCaseManager, aiCloseNote, aiHandoff, aiNextSteps, aiPatterns, aiProviders, aiReply, aiSpanish, aiSummary, aiTriage, aiWeeklyBrief, aiWording,
  type AiResult,
} from './ai-actions';
import { setCaseManager } from './actions';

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

/** The editor for a text message, with ways to ask the AI for a rewrite that still has to pass the usual checks. */
export function AiWordingBox({ keyName, start, max, enabled }: { keyName: string; start: string; max: number; enabled: boolean }) {
  const [body, setBody] = useState(start);
  const [wish, setWish] = useState('');
  const [error, setError] = useState('');
  const [spanish, setSpanish] = useState('');
  const [busy, go] = useTransition();
  const rewrite = (instruction: string) => go(async () => {
    const r = await aiWording(keyName, body, instruction);
    if (r.error) setError(r.error);
    else { setError(''); setBody(r.text ?? body); }
  });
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
          <p className="row" style={{ justifyContent: 'flex-start', gap: 6 }}>
            <button type="button" className="alt small" disabled={busy} onClick={() => rewrite('Use simpler, shorter words at about a sixth-grade reading level.')}>Plainer words</button>
            <button type="button" className="alt small" disabled={busy} onClick={() => rewrite('Make it shorter.')}>Shorter</button>
            <button type="button" className="alt small" disabled={busy} onClick={() => rewrite('Make it warmer and kinder, without being long.')}>Warmer</button>
          </p>
          <label>Or say what should change
            <input value={wish} maxLength={200} placeholder="Shorter, warmer, simpler words…" onChange={(e) => setWish(e.target.value)} />
          </label>
          <p>
            <button type="button" className="alt small" disabled={busy} onClick={() => rewrite(wish)}>{busy ? 'Writing…' : 'Rewrite it'}</button>
            <button
              type="button"
              className="alt small"
              disabled={busy}
              onClick={() => go(async () => {
                const r = await aiSpanish(keyName, body);
                if (r.error) setError(r.error);
                else { setError(''); setSpanish(r.text ?? ''); }
              })}
            >Spanish preview</button>
          </p>
          <p className="muted">Rewrites fill the box above. Nothing is saved or sent until you press Save draft, and a program manager still has to approve it.</p>
          {error && <p className="err" role="alert">{error}</p>}
          {spanish && (
            <div className="wording">
              <b>Spanish preview</b> (to read only)
              <p>{spanish}</p>
              <p className="muted">The app sends one wording to everyone, so this cannot be saved yet. It is here so a Spanish-speaking colleague can check how it reads.</p>
            </div>
          )}
        </details>
      )}
    </div>
  );
}

/** Ranks the open alerts, most urgent first, on the Alerts page. */
export function Triage({ enabled }: { enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiTriage()))}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Ranking…' : 'Rank by who needs help first (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.ranked && (
        <>
          <ol className="todo">
            {r.ranked.map((x) => (
              <li key={x.alertId}>
                <Link href={`/alerts/${x.alertId}`}><b>{x.personName}</b></Link>
                <span className="muted">{x.reason}</span>
              </li>
            ))}
          </ol>
          <p className="muted">A suggested order only. {PRIVACY} It sees the type of each alert, age and counts, not who the person is.</p>
        </>
      )}
    </div>
  );
}

/** Which approved reply fits, on an alert screen. */
export function ReplyHelp({ alertId, enabled }: { alertId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt wide" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiReply(alertId)))}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Reading…' : 'Which reply fits? (AI)'}
      </button>
      <p className="muted">This sends the person&apos;s last message to the AI, with names and numbers removed. It only suggests an approved message. Nothing is sent to the person.</p>
      <Result r={r} />
      {r?.reply && (
        <div className="wording">
          <b>{r.reply.label}</b> <span className="muted">· {r.reply.reason}</span>
          <p>{r.reply.sample}</p>
        </div>
      )}
    </div>
  );
}

/** Providers that may suit a person, above the visit form. */
export function ProviderSuggest({ personId, enabled }: { personId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiProviders(personId)))}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Looking…' : 'Suggest a provider (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.picks && (
        <>
          <ul className="todo">{r.picks.map((x) => <li key={x.id}><b>{x.name}</b><span className="muted">{x.reason}</span></li>)}</ul>
          <p className="muted">A starting point from the type of visit and where each provider is. Pick one in the form below. Check availability yourself.</p>
        </>
      )}
    </div>
  );
}

/** Which case manager should take a person, for a program manager. */
export function CaseManagerSuggest({ personId, enabled, tab }: { personId: number; enabled: boolean; tab: string }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt small" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiCaseManager(personId)))}>
        <Sparkles aria-hidden size={14} /> {busy ? 'Thinking…' : 'Suggest who (AI)'}
      </button>
      <Result r={r} />
      {r?.pick && (
        <form action={setCaseManager}>
          <input type="hidden" name="personId" value={personId} />
          <input type="hidden" name="tab" value={tab} />
          <input type="hidden" name="caseManagerId" value={r.pick.id} />
          <p><b>{r.pick.name}</b> <span className="muted">· {r.pick.reason}</span></p>
          <p><button className="small">Assign to {r.pick.name}</button></p>
        </form>
      )}
    </div>
  );
}

/** A hand-off note for the next case manager. */
export function Handoff({ personId, enabled }: { personId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiHandoff(personId)))}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Writing…' : 'Hand-off note (AI)'}
      </button>
      <Result r={r} />
      {r?.text && (
        <>
          <p style={{ whiteSpace: 'pre-line' }}>{r.text}</p>
          <p className="muted">{PRIVACY} Made from visits, alerts and message counts only.</p>
        </>
      )}
    </div>
  );
}

/** The week in a few sentences, for a program manager. */
export function WeeklyBrief({ enabled }: { enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt small" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiWeeklyBrief()))}>
        <Sparkles aria-hidden size={14} /> {busy ? 'Writing…' : 'Write the weekly brief (AI)'}
      </button>
      <Result r={r} />
      {r?.text && <p style={{ whiteSpace: 'pre-line' }}>{r.text}</p>}
    </div>
  );
}

/** Patterns in kept and missed visits, for a program manager. */
export function Patterns({ enabled }: { enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" disabled={busy || !enabled} onClick={() => start(async () => setR(await aiPatterns()))}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Looking…' : 'Look for patterns (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.steps && (
        <>
          <ul>{r.steps.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <p className="muted">From counts of kept and missed treatment visits in the last 90 days, by weekday, time of day, provider and reason. No one is named. These are patterns, not causes.</p>
        </>
      )}
    </div>
  );
}
