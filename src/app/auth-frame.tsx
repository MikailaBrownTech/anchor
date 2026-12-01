// The frame around the front page and the sign-in pages: a navy brand panel beside a white card.
import { Anchor, BellRing, CalendarCheck, MessageSquare, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import './(staff)/staff.css';

const POINTS = [
  { icon: BellRing, text: 'See who needs attention' },
  { icon: CalendarCheck, text: 'Keep track of visits' },
  { icon: MessageSquare, text: 'Follow up by text or phone' },
];

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="app auth">
      <aside className="auth-brand">
        <p className="brand"><Anchor aria-hidden size={40} /> Anchor</p>
        <p className="tagline">Help people reach their next step.</p>
        <ul>
          {POINTS.map((p) => <li key={p.text}><p.icon aria-hidden size={20} /> {p.text}</li>)}
        </ul>
        <p className="fine"><ShieldCheck aria-hidden size={18} /> Staff views and changes are logged.</p>
      </aside>
      <main className="auth-main">
        <div className="auth-box">{children}</div>
      </main>
    </div>
  );
}
