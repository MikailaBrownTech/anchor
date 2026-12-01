'use client';

import { useState } from 'react';

const input = { width: '100%', font: 'inherit', padding: 12, border: '1px solid #9fb0ba', borderRadius: 8 } as const;
// The words Anchor understands. Anything else is answered with a "we did not understand" message.
const QUICK = ['START', 'YES', 'NO', 'HELP', 'CALL ME', 'RIDE', 'PHONE', 'VISIT', '1', '2', '3', 'STOP'];

/** Deleting an enrollment cannot be undone, so it asks first. */
export function DeleteEnrollmentButton({ phone, to }: { phone: string; to: string }) {
  return (
    <form
      method="post"
      action="/sim/delete"
      onSubmit={(e) => {
        if (!window.confirm(`Delete everything for ${phone}: enrollment, consent, appointments, alerts and texts?`)) e.preventDefault();
      }}
      style={{ display: 'inline' }}
    >
      <input type="hidden" name="phone" value={phone} />
      <input type="hidden" name="to" value={to} />
      <button style={{ font: 'inherit', fontSize: '.9rem', padding: '8px 12px', background: '#fff', color: '#a4262c', border: '1px solid #a4262c', borderRadius: 8 }}>
        Delete enrollment…
      </button>
    </form>
  );
}

export function SimForm({ phone, to }: { phone: string; to: string }) {
  const [body, setBody] = useState('');
  const empty = body.trim() === '';

  return (
    <form method="post" action="/sim/send" style={{ background: '#fff', border: '1px solid #d5dee3', borderRadius: 10, padding: 14 }}>
      <label>Your phone<input name="phone" defaultValue={phone} style={input} /></label>
      <label>Text to<input name="to" defaultValue={to} style={input} /></label>
      <label>
        Message
        <input name="body" value={body} onChange={(e) => setBody(e.target.value)} autoFocus autoComplete="off" style={input} />
      </label>
      <p style={{ marginBottom: 4, color: '#566873', fontSize: '.9rem' }}>Quick replies (tap to fill, then Send):</p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {QUICK.map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => setBody(w)}
            style={{ font: 'inherit', fontSize: '.9rem', padding: '6px 10px', background: '#e3edf2', border: 0, borderRadius: 999, cursor: 'pointer' }}
          >
            {w}
          </button>
        ))}
      </div>
      <p>
        <button
          disabled={empty}
          style={{
            font: 'inherit', fontWeight: 700, padding: '14px 18px', border: 0, borderRadius: 8, color: '#fff',
            background: empty ? '#9fb0ba' : '#14202b', cursor: empty ? 'not-allowed' : 'pointer',
          }}
        >
          Send
        </button>
        {empty && <span style={{ color: '#566873', fontSize: '.9rem' }}> Type a message first.</span>}
      </p>
    </form>
  );
}
