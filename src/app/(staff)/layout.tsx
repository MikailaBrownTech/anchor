import { eq } from 'drizzle-orm';
import { Anchor, Building2, LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { signOut } from '../(auth)/actions';
import * as s from '@/db/schema';
import { getCtx } from '@/server/runtime';
import { authState, requireStaff } from '@/server/session';
import { canManage } from '@/server/staff';
import { setView } from './actions';
import { SideNav } from './side-nav';
import { Avatar, roleName } from './ui';
import './staff.css';

export const dynamic = 'force-dynamic';

export default async function StaffLayout({ children }: { children: ReactNode }) {
  const staff = await requireStaff();
  const [org] = await getCtx().db.select({ name: s.orgs.name }).from(s.orgs).where(eq(s.orgs.id, staff.orgId));
  // `staff` carries the permissions of the current view; the account's own role decides who may switch.
  const account = (await authState()).staff ?? staff;
  const staffView = canManage(account) && !canManage(staff);
  return (
    <div className="app shell">
      <aside className="side">
        <p className="brand"><Anchor aria-hidden size={28} /> Anchor</p>
        <SideNav manager={canManage(staff)} />
      </aside>
      <div className="stage">
        <header className="topbar">
          <span className="org"><Building2 aria-hidden size={18} /> {org?.name}</span>
          {canManage(account) && (
            <form action={setView} className="viewswitch" role="group" aria-label="View">
              <button name="view" value="staff" aria-pressed={staffView}>Staff view</button>
              <button name="view" value="admin" aria-pressed={!staffView}>Admin view</button>
            </form>
          )}
          <span className="who">
            <Avatar name={staff.name} />
            <span><b>{staff.name}</b><br /><span className="muted">{roleName(account.role)}</span></span>
          </span>
          <form action={signOut}><button className="alt small"><LogOut aria-hidden size={16} /> Sign out</button></form>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
