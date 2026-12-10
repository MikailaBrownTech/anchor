'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';

export type PhoneMsg = { id: number; out: boolean; body: string; status: string; at: string };

// The words Anchor understands. Anything else is answered with a "we did not understand" message.
const QUICK = ['START', 'YES', 'Lucas Gates', 'NO', 'HELP', 'CALL ME', 'RIDE', 'PHONE', 'VISIT', '1', '2', '3', 'STOP'];

const zone = 'America/New_York';
const dayKey = (d: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(d));
const stampOf = (d: string, today: string) => {
  const t = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(d));
  if (dayKey(d) === today) return <><b>Today</b> {t}</>;
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(d));
  return <><b>{day}</b> {t}</>;
};

/** A phone that looks and behaves like Messages. Anchor's texts are the gray bubbles; what the person types is blue. */
export function IPhone({ phone, to, name, msgs }: { phone: string; to: string; name: string; msgs: PhoneMsg[] }) {
  const [body, setBody] = useState('');
  const thread = useRef<HTMLDivElement>(null);
  const [posting, setPosting] = useState('');
  const [failed, setFailed] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const router = useRouter();
  const busy = posting !== '' || refreshing;
  const empty = body.trim() === '';

  // Sends in the background and redraws only what changed, so the phone never blinks or reloads.
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (empty || busy) return;
    const data = new FormData(e.currentTarget);
    const text = body;
    setPosting(text);
    setBody('');
    setFailed(false);
    try {
      // The route answers with a redirect for browsers without script; there is no need to follow it here.
      const res = await fetch('/sim/send', { method: 'POST', body: data, redirect: 'manual' });
      if (res.type !== 'opaqueredirect' && !res.ok) throw new Error(String(res.status));
      startRefresh(() => { router.refresh(); setPosting(''); });
    } catch {
      setPosting('');
      setBody(text);
      setFailed(true);
    }
  }
  useEffect(() => { const el = thread.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs.length, posting, failed]);
  const today = dayKey(new Date().toISOString());
  const lastMine = [...msgs].reverse().find((m) => !m.out)?.id;

  return (
    <div className="iphone" aria-label="Simulated phone">
      <span className="power" />
      <div className="screen">
        <div className="island" />
        <div className="status">
          <span>9:41</span>
          <span className="icons" aria-hidden>
            <svg width="18" height="12" viewBox="0 0 18 12" fill="#000"><rect x="0" y="8" width="3" height="4" rx=".8" /><rect x="5" y="5.5" width="3" height="6.5" rx=".8" /><rect x="10" y="3" width="3" height="9" rx=".8" /><rect x="15" y="0" width="3" height="12" rx=".8" /></svg>
            <svg width="17" height="12" viewBox="0 0 17 12" fill="none" stroke="#000" strokeWidth="1.8" strokeLinecap="round"><path d="M1.5 4.4a10 10 0 0 1 14 0M4 7a6.4 6.4 0 0 1 9 0" /><circle cx="8.5" cy="10" r="1.2" fill="#000" stroke="none" /></svg>
            <svg width="27" height="13" viewBox="0 0 27 13" fill="none"><rect x=".5" y=".5" width="23" height="12" rx="3.6" stroke="#000" opacity=".4" /><rect x="2" y="2" width="20" height="9" rx="2.4" fill="#000" /><path d="M25 4.4v4.2c.9-.3 1.5-1.2 1.5-2.1S25.900 4.700 25 4.400z" fill="#000" opacity=".45" /></svg>
          </span>
        </div>
        <div className="imsg-head">
          <span className="back">
            <svg width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="#007aff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M10 2 2 10l8 8" /></svg>
          </span>
          <span className="who">
            <span className="avatar" aria-hidden>
              <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="5" r="2.6" /><path d="M12 8v13M6 13H3a9 9 0 0 0 18 0h-3" /></svg>
            </span>
            <span className="name">{name} <i>›</i></span>
          </span>
          <span className="vid" aria-hidden>
            <svg width="28" height="20" viewBox="0 0 28 20" fill="#007aff"><rect x="0" y="2" width="19" height="16" rx="4.5" /><path d="M21 8.600 27 4.500v11l-6-4.100z" /></svg>
          </span>
        </div>

        <div className="thread" ref={thread}>
          {msgs.length === 0 && !posting && <div className="empty">No texts yet. Try the START button below.</div>}
          {msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const next = msgs[i + 1];
            const newStamp = !prev || new Date(m.at).getTime() - new Date(prev.at).getTime() > 3600_000;
            const tail = !next || next.out !== m.out || new Date(next.at).getTime() - new Date(m.at).getTime() > 3600_000;
            const me = !m.out;
            return (
              <div key={m.id}>
                {newStamp && <div className="stamp">{stampOf(m.at, today)}</div>}
                <div className={`row ${me ? 'me' : ''} ${!newStamp && prev && prev.out !== m.out ? 'gap' : ''}`}>
                  <div className={`b ${me ? 'me' : 'them'} ${tail ? 'tail' : ''}`}>{m.body}</div>
                </div>
                {m.out && m.status === 'failed' && <div className="receipt bad" style={{ textAlign: 'left' }}>Not delivered</div>}
                {me && m.id === lastMine && <div className="receipt">Delivered</div>}
              </div>
            );
          })}
          {posting && <div className="row me gap"><div className="b me tail">{posting}</div></div>}
          {failed && <div className="receipt bad">Not sent. Try again.</div>}
        </div>

        <div className="chips">
          {QUICK.map((w) => <button key={w} type="button" onClick={() => setBody(w)}>{w}</button>)}
        </div>
        <form method="post" action="/sim/send" onSubmit={send} className="compose">
          <input type="hidden" name="phone" value={phone} />
          <input type="hidden" name="to" value={to} />
          <span className="plus" aria-hidden>
            <svg width="14" height="14" viewBox="0 0 14 14" stroke="#6b6b70" strokeWidth="2.4" strokeLinecap="round"><path d="M7 1v12M1 7h12" /></svg>
          </span>
          <span className="field">
            <input name="body" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Text Message" autoComplete="off" aria-label="Message" />
            <button className="send" disabled={empty || busy} aria-label="Send">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M7 13V2M2.500 6.500 7 2l4.500 4.500" /></svg>
            </button>
          </span>
        </form>
        <div className="home"><i /></div>
      </div>
    </div>
  );
}
