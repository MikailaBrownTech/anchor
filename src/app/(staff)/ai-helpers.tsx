'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  aiApplyStep, aiCaseCloseNote, aiCaseManager, aiClaim, aiCloseNote, aiHandoff, aiNextSteps, aiNoteDraft, aiPatterns, aiProviders, aiReply, aiSaveNote, aiSendReply,
  aiSpanish, aiSummary, aiTriage, aiWeeklyBrief, aiWording,
  type AiResult,
} from './ai-actions';
import { addNoteEntry, closeCaseAction, setCaseManager } from './actions';

const OFF = 'AI help is not turned on yet. A program manager adds the Anthropic key in the site settings.';
const PRIVACY = 'Suggestions only. Names, phone numbers and emails are never sent.';
export const PICK_PROVIDER = 'anchor:pick-provider';

function Result({ r }: { r: AiResult | null }) {
  if (!r) return null;
  if (r.error) return <p className="err" role="alert">{r.error}</p>;
  return null;
}

/** Copies text, for the AI results that are for reading or pasting rather than doing. */
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="alt small"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setDone(true); } catch { setDone(false); }
      }}
    >{done ? 'Copied' : 'Copy'}</button>
  );
}

/** Saves AI-written text as a note on a person's record, marked as AI-assisted. */
function SaveAsNote({ personId, text }: { personId: number; text: string }) {
  const [msg, setMsg] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  const router = useRouter();
  return (
    <>
      <button
        type="button"
        className="small"
        disabled={busy || msg?.text !== undefined}
        onClick={() => start(async () => { const r = await aiSaveNote(personId, text); setMsg(r); if (!r.error) router.refresh(); })}
      >{msg?.text ? 'Saved as a note' : busy ? 'Saving…' : 'Save as a note'}</button>
      {msg?.error && <span className="err" role="alert">{msg.error}</span>}
    </>
  );
}

/** Suggested next steps on an alert screen, each with a button to do it when there is something to press. */
export function NextSteps({ alertId, enabled }: { alertId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [done, setDone] = useState<Record<number, AiResult>>({});
  const [busy, start] = useTransition();
  const router = useRouter();
  const apply = (i: number, kind: string, key: string, text: string) => {
    if (kind === 'text' && !window.confirm('Send this text to the person now?')) return;
    start(async () => {
      const res = await aiApplyStep(alertId, kind, key, text);
      setDone((d) => ({ ...d, [i]: res }));
      if (!res.error) router.refresh();
    });
  };
  return (
    <div>
      <button type="button" className="alt wide" disabled={busy || !enabled} onClick={() => start(async () => { setDone({}); setR(await aiNextSteps(alertId)); })}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Working…' : 'Suggest next steps (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.options && (
        <>
          <ul className="todo">
            {r.options.steps.map((x, i) => (
              <li key={i} style={{ alignItems: 'flex-start' }}>
                <span className="grow">{x.text}</span>
                {x.action?.kind === 'visit' && <Link className="btn alt small" href={`/people/${r.options!.personId}?tab=visits`}>{x.action.label}</Link>}
                {x.action && x.action.kind !== 'visit' && !done[i]?.text && (
                  <button type="button" className="small" disabled={busy} onClick={() => apply(i, x.action!.kind, x.action!.key ?? '', x.text)}>{x.action.label}</button>
                )}
                {done[i]?.text && <span className="tag good">{done[i].text}</span>}
                {done[i]?.error && <span className="err" role="alert">{done[i].error}</span>}
              </li>
            ))}
          </ul>
          <p className="muted">{PRIVACY} Nothing happens until you press a button.</p>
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
          <p className="muted">Tick what you did. Do not type names or numbers. The draft fills the box below; press Save and close to use it.</p>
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

/** A plain summary of a person on their page, which can be saved as a note. */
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
          <p className="row" style={{ justifyContent: 'flex-start' }}><SaveAsNote personId={personId} text={r.text} /><CopyButton text={r.text} /></p>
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
          <p className="muted">A rewrite fills the box above. Press <b>Save draft</b> to use it; a program manager still has to approve it before anyone is texted.</p>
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

/** Ranks the open alerts, most urgent first, with a way to open or start each. */
export function Triage({ enabled }: { enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [claimed, setClaimed] = useState<Record<number, AiResult>>({});
  const [busy, start] = useTransition();
  const router = useRouter();
  return (
    <div>
      <button type="button" disabled={busy || !enabled} onClick={() => start(async () => { setClaimed({}); setR(await aiTriage()); })}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Ranking…' : 'Rank by who needs help first (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.ranked && (
        <>
          <ol className="todo">
            {r.ranked.map((x) => (
              <li key={x.alertId}>
                <span className="grow"><Link href={`/alerts/${x.alertId}`}><b>{x.personName}</b></Link> <span className="muted">{x.reason}</span></span>
                {claimed[x.alertId]?.text ? <span className="tag good">{claimed[x.alertId].text}</span> : (
                  <button
                    type="button"
                    className="alt small"
                    disabled={busy}
                    onClick={() => start(async () => { const res = await aiClaim(x.alertId); setClaimed((c) => ({ ...c, [x.alertId]: res })); if (!res.error) router.refresh(); })}
                  >I am on it</button>
                )}
                {claimed[x.alertId]?.error && <span className="err" role="alert">{claimed[x.alertId].error}</span>}
                <Link className="btn small" href={`/alerts/${x.alertId}`}>Open</Link>
              </li>
            ))}
          </ol>
          <p className="muted">A suggested order only. {PRIVACY} It sees the type of each alert, its age and counts, not who the person is.</p>
        </>
      )}
    </div>
  );
}

/** Which approved reply fits, with a button to send it. */
export function ReplyHelp({ alertId, enabled }: { alertId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [sent, setSent] = useState<AiResult | null>(null);
  const [busy, start] = useTransition();
  const router = useRouter();
  return (
    <div>
      <button type="button" className="alt wide" disabled={busy || !enabled} onClick={() => start(async () => { setSent(null); setR(await aiReply(alertId)); })}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Reading…' : 'Which reply fits? (AI)'}
      </button>
      <p className="muted">This sends the person&apos;s last message to the AI, with names and numbers removed. It only suggests an approved message.</p>
      <Result r={r} />
      {r?.reply && (
        <div className="wording">
          <b>{r.reply.label}</b> <span className="muted">· {r.reply.reason}</span>
          <p>{r.reply.sample}</p>
          {!sent?.text && (
            <button
              type="button"
              className="small"
              disabled={busy}
              onClick={() => {
                if (!window.confirm('Send this reply to the person now?')) return;
                start(async () => { const res = await aiSendReply(alertId, r.reply!.key); setSent(res); if (!res.error) router.refresh(); });
              }}
            >Send this reply (texts them)</button>
          )}
          {sent?.text && <span className="tag good">{sent.text}</span>}
          {sent?.error && <span className="err" role="alert">{sent.error}</span>}
        </div>
      )}
    </div>
  );
}

/** Providers that may suit a person. "Use this provider" fills in the visit form below. */
export function ProviderSuggest({ personId, enabled }: { personId: number; enabled: boolean }) {
  const [r, setR] = useState<AiResult | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button type="button" className="alt" disabled={busy || !enabled} onClick={() => start(async () => { setChosen(null); setR(await aiProviders(personId)); })}>
        <Sparkles aria-hidden size={16} /> {busy ? 'Looking…' : 'Suggest a provider (AI)'}
      </button>
      {!enabled && <p className="muted">{OFF}</p>}
      <Result r={r} />
      {r?.picks && (
        <>
          <ul className="todo">
            {r.picks.map((x) => (
              <li key={x.id}>
                <span className="grow"><b>{x.name}</b> <span className="muted">{x.reason}</span></span>
                <button
                  type="button"
                  className="small"
                  onClick={() => { window.dispatchEvent(new CustomEvent(PICK_PROVIDER, { detail: x.id })); setChosen(x.id); }}
                >{chosen === x.id ? 'Chosen in the form' : 'Use this provider'}</button>
              </li>
            ))}
          </ul>
          <p className="muted">A starting point from the type of visit and where each provider is. Pressing the button picks it in the form below; you still choose the time and save. Check availability yourself.</p>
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

/** A hand-off note for the next case manager, which can be saved to the record. */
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
          <p className="row" style={{ justifyContent: 'flex-start' }}><SaveAsNote personId={personId} text={r.text} /><CopyButton text={r.text} /></p>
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
      {r?.text && (
        <>
          <p style={{ whiteSpace: 'pre-line' }}>{r.text}</p>
          <p><CopyButton text={r.text} /></p>
        </>
      )}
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
          <p><CopyButton text={r.steps.map((x) => `- ${x}`).join('\n')} /></p>
          <p className="muted">From counts of kept and missed treatment visits in the last 90 days, by weekday, time of day, provider and reason. No one is named. These are patterns, not causes.</p>
        </>
      )}
    </div>
  );
}

/** Writing a note about a person, by hand or with AI help. An AI-assisted note says so. */
export function NoteComposer({ personId, tab, enabled }: { personId: number; tab: string; enabled: boolean }) {
  const [body, setBody] = useState('');
  const [ai, setAi] = useState(false);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const draft = (rough: string) => start(async () => {
    const r = await aiNoteDraft(personId, rough);
    if (r.error) setError(r.error);
    else { setError(''); setBody(r.text ?? ''); setAi(true); }
  });
  return (
    <form action={addNoteEntry}>
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="tab" value={tab} />
      <input type="hidden" name="source" value={ai ? 'ai' : 'staff'} />
      <label>New note (no clinical details)
        <textarea name="body" rows={6} maxLength={1000} required value={body} onChange={(e) => setBody(e.target.value)} placeholder="What happened, what was agreed, what is next." />
        <span className="muted">{body.length} / 1000 characters</span>
      </label>
      {enabled && (
        <p className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
          <button type="button" className="alt small" disabled={busy || !body.trim()} onClick={() => draft(body)}><Sparkles aria-hidden size={14} /> Tidy my jottings (AI)</button>
          <button type="button" className="alt small" disabled={busy} onClick={() => draft('')}><Sparkles aria-hidden size={14} /> Draft from recent activity (AI)</button>
        </p>
      )}
      {busy && <p className="muted">Writing…</p>}
      {ai && <p className="info">This draft was written with AI help. Read it, correct anything, then save. It will be marked as AI-assisted.</p>}
      {error && <p className="err" role="alert">{error}</p>}
      <p><button>Save note</button></p>
      {enabled && <p className="muted">{PRIVACY} Tidying uses only the words you typed, with names and numbers removed.</p>}
    </form>
  );
}

/** Closing a case: a reason and a written note are both required. AI can draft the note from the record and any jottings. */
export function CloseCaseForm({ personId, reasons, min, max, enabled }: { personId: number; reasons: readonly string[]; min: number; max: number; enabled: boolean }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [ai, setAi] = useState(false);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const draft = () => start(async () => {
    const r = await aiCaseCloseNote(personId, reason, note);
    if (r.error) setError(r.error);
    else { setError(''); setNote(r.text ?? ''); setAi(true); }
  });
  const short = note.trim().length < min;
  return (
    <form action={closeCaseAction}>
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="source" value={ai ? 'ai' : 'staff'} />
      <label>Why is the case closing?
        <select name="reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="" disabled>Choose a reason</option>
          {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </label>
      <label>Closing note (required, no clinical details)
        <textarea name="note" rows={5} minLength={min} maxLength={max} required value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Why it is closing, where things stood, and anything the next person should know if it is reopened." />
        <span className="muted">{note.trim().length} / {max} characters{short ? `, at least ${min}` : ''}</span>
      </label>
      {enabled && (
        <p className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
          <button type="button" className="alt small" disabled={busy || !reason} onClick={draft}>
            <Sparkles aria-hidden size={14} /> {note.trim() ? 'Write it up from my jottings (AI)' : 'Draft from the record (AI)'}
          </button>
          {!reason && <span className="muted">Choose a reason first.</span>}
        </p>
      )}
      {busy && <p className="muted">Writing…</p>}
      {ai && <p className="info">This draft was written with AI help. Read it, correct anything, then close the case. The note will be marked as AI-assisted.</p>}
      {error && <p className="err" role="alert">{error}</p>}
      <p className="muted">Closing stops all texts and emails, closes their open alerts, and takes them off every working list. The record stays, and the case can be reopened.</p>
      <p><button className="danger" disabled={!reason || short}>Close the case</button></p>
      {enabled && <p className="muted">{PRIVACY}</p>}
    </form>
  );
}
