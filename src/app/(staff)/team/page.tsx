import { ClipboardList, UsersRound } from 'lucide-react';
import { redirect } from 'next/navigation';
import { fmtWhen } from '@/lib/time';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { canManage, teamAndAudit } from '@/server/staff';
import { Avatar, PageHead, Panel, roleName } from '../ui';

export const dynamic = 'force-dynamic';

export default async function TeamPage() {
  const staff = await requireStaff();
  if (!canManage(staff)) redirect('/caseload');
  const { team, log } = await teamAndAudit(getCtx(), staff);
  return (
    <>
      <PageHead icon={UsersRound} title="Team and audit" sub="Who can use Anchor, and what has been viewed or changed." />
      <Panel icon={UsersRound} title="Team">
        <div className="scroll">
        <table>
          <thead><tr><th>Name</th><th>Role</th><th>Can sign in</th></tr></thead>
          <tbody>
            {team.map((m) => (
              <tr key={m.id}>
                <td><span className="row" style={{ justifyContent: 'flex-start' }}><Avatar name={m.name} /> {m.name}</span></td>
                <td><span className="tag">{roleName(m.role)}</span></td>
                <td><span className={`tag ${m.authUserId ? 'good' : 'warn'}`}>{m.authUserId ? 'Yes' : 'Not linked'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Panel>
      <Panel icon={ClipboardList} title="Audit log (latest 100)">
        <div className="scroll">
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Person</th></tr></thead>
          <tbody>
            {log.map(({ entry, staffName }) => (
              <tr key={entry.id}><td>{fmtWhen(entry.at)}</td><td>{staffName ?? 'system'}</td><td>{entry.action}</td><td>{entry.personId ?? ''}</td></tr>
            ))}
          </tbody>
        </table>
        </div>
      </Panel>
    </>
  );
}
