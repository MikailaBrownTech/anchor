'use client';

import Link from 'next/link';
import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { BarChart3, Building2, HeartHandshake, DoorOpen, Link2, Menu, X, Workflow, Bell, CalendarDays, Car, LayoutDashboard, MessageSquare, QrCode, Trash2, UserPlus, UserRound, UserRoundPlus, Users, UsersRound } from 'lucide-react';

const LINKS = [
  { group: '', href: '/caseload', label: 'Dashboard', icon: LayoutDashboard, manager: false },
  { group: '', href: '/mine', label: 'My caseload', icon: UserRound, manager: false },
  { group: '', href: '/alerts', label: 'Alerts', icon: Bell, manager: false },
  { group: '', href: '/release', label: 'Releases', icon: DoorOpen, manager: false },
  { group: '', href: '/enrollment', label: 'Enrollment', icon: UserRoundPlus, manager: false },
  { group: '', href: '/at-risk', label: 'Slipping away', icon: HeartHandshake, manager: false },
  { group: '', href: '/referrals', label: 'Referrals', icon: Workflow, manager: false },
  { group: '', href: '/rides', label: 'Rides', icon: Car, manager: false },
  { group: '', href: '/calendar', label: 'Calendar', icon: CalendarDays, manager: false },
  { group: '', href: '/people', label: 'People', icon: Users, manager: false },
  { group: '', href: '/people/new', label: 'Add a person', icon: UserPlus, manager: false },
  { group: '', href: '/resources', label: 'Resources', icon: Link2, manager: false },
  { group: 'Program tools', href: '/cards', label: 'Release cards', icon: QrCode, manager: false },
  { group: 'Program tools', href: '/providers', label: 'Providers', icon: Building2, manager: false },
  { group: 'Program tools', href: '/templates', label: 'Text messages', icon: MessageSquare, manager: false },
  { group: 'Program tools', href: '/privacy', label: 'Data removal', icon: Trash2, manager: true },
  { group: 'Program tools', href: '/outcomes', label: 'Outcomes', icon: BarChart3, manager: true },
  { group: 'Team & admin', href: '/team', label: 'Team and audit', icon: UsersRound, manager: true },
];

function current(path: string): string {
  if (path.startsWith('/alerts')) return '/alerts';
  if (path === '/people/new') return path;
  if (path.startsWith('/people')) return '/people';
  return path;
}

/** Hiding a link is only tidiness: each manager page checks the role again on the server. */
export function SideNav({ manager, badges = {} }: { manager: boolean; badges?: Record<string, number> }) {
  const path = usePathname();
  const active = current(path);
  // The menu is remembered with the page it was opened on, so moving to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const links = LINKS.filter((l) => manager || !l.manager);
  return (
    <>
    <button type="button" className="menubtn" aria-expanded={open} aria-controls="mainnav" onClick={() => setOpenOn(open ? null : path)}>
      {open ? <X aria-hidden size={18} /> : <Menu aria-hidden size={18} />} Menu
    </button>
    <nav id="mainnav" className={`sidenav ${open ? 'open' : ''}`} aria-label="Main">
      {links.map((l, i) => (
        <div key={l.href}>
          {l.group && l.group !== links[i - 1]?.group && <p className="group">{l.group}</p>}
          <Link href={l.href} aria-current={active === l.href ? 'page' : undefined}>
            <l.icon aria-hidden size={20} /> {l.label}
            {badges[l.href] ? <span className={`navbadge ${l.href === '/alerts' ? 'hot' : ''}`}>{badges[l.href]}</span> : null}
          </Link>
        </div>
      ))}
    </nav>
    </>
  );
}
