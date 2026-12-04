// Pieces shared by the staff screens.
import {
  Archive, Bell, Bus, CalendarCheck, CircleHelp, CircleX, MessageCircleQuestion, Phone, PhoneOff, Send, Trash2, UserPlus,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { Priority } from '@/lib/priority';

export const ALERT_LABEL: Record<string, string> = {
  help: 'Asked for help',
  no: 'Replied NO',
  ride: 'Ride needed',
  missed: 'Record visit outcome',
  no_reply: 'No reply',
  undelivered: 'Message not delivered',
  new_enrollment: 'New person needs a time',
  unclear: 'Messages not understood',
  call_needed: 'Calls only: call them',
  wrong_number: 'Wrong phone or email',
  delete_request: 'Asked to remove their data',
  no_show: 'Did not make it',
  closed_reply: 'Closed case texted in',
};

const ALERT_ICON: Record<string, LucideIcon> = {
  help: CircleHelp, no: CircleX, ride: Bus, missed: CalendarCheck, no_reply: Send, undelivered: PhoneOff,
  no_show: CircleX, new_enrollment: UserPlus, unclear: MessageCircleQuestion, call_needed: Phone, wrong_number: PhoneOff, delete_request: Trash2, closed_reply: Archive,
};

export function AlertIcon({ kind, size = 20 }: { kind: string; size?: number }) {
  const Icon = ALERT_ICON[kind] ?? Bell;
  return <Icon aria-hidden size={size} />;
}

type AlertFlags = { status: string; escalated: boolean; afterHours: boolean; dueAt: Date | null };

export const isOverdue = (alert: AlertFlags, now: Date) =>
  alert.status !== 'closed' && !!alert.dueAt && alert.dueAt.getTime() < now.getTime();

export function PriorityTag({ priority }: { priority: Priority }) {
  return <span className={`tag ${priority === 'High' ? 'hot' : priority === 'Medium' ? 'warn' : ''}`}>{priority}</span>;
}

/** Who has an alert, and whether they have started. */
export const ownerText = (status: string, name: string | null) =>
  !name ? 'Unassigned' : status === 'open' ? `${name} (not started)` : name;

/** The warning labels an alert carries. */
export function AlertTags({ alert, now }: { alert: AlertFlags; now: Date }) {
  return (
    <>
      {alert.escalated && alert.status !== 'closed' && <span className="tag hot">Escalated</span>}
      {isOverdue(alert, now) && <span className="tag hot">Overdue</span>}
      {alert.afterHours && <span className="tag warn">After hours</span>}
    </>
  );
}

const STATUS_TONE: Record<string, string> = { active: 'good', pending: 'warn', paused: 'warn', unreachable: 'hot', stopped: '', closed: '' };
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function StatusTag({ status }: { status: string }) {
  return <span className={`tag ${STATUS_TONE[status] ?? ''}`}>{cap(status)}</span>;
}

export const roleName = (role: string) => cap(role.replace('_', ' '));

const initials = (name: string) => name.split(/[\s.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return <span className={`avatar ${large ? 'large' : ''}`} aria-hidden>{initials(name)}</span>;
}

export function PageHead({ icon: Icon, title, sub, children }: { icon: LucideIcon; title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="pagehead">
      <span className="headicon" aria-hidden><Icon size={26} /></span>
      <div className="grow">
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

/** A card with a titled, iconed heading. */
export function Panel({ icon: Icon, title, action, children, id }: { icon: LucideIcon; title: string; action?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="card" id={id}>
      <div className="panelhead">
        <h2><Icon aria-hidden size={20} /> {title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({ icon: Icon, label, value, detail, tone = '' }: { icon: LucideIcon; label: string; value: ReactNode; detail?: string; tone?: string }) {
  return (
    <div className={`tile ${tone}`}>
      <span className="tile-icon" aria-hidden><Icon size={24} /></span>
      <div>
        <div className="tile-label">{label}</div>
        <div className="tile-value">{value}</div>
        {detail && <div className="muted">{detail}</div>}
      </div>
    </div>
  );
}

export type Flash = { ok?: string; error?: string };

export function Message({ ok, error }: Flash) {
  if (error) return <p className="err" role="alert">{error}</p>;
  if (ok) return <p className="ok" role="status">{ok}</p>;
  return null;
}
