import { Bell } from 'lucide-react';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, listAlerts } from '@/server/staff';
import { aiEnabled } from '@/server/ai';
import { AlertTable } from '../alert-table';
import { Triage } from '../ai-helpers';
import { Message, PageHead, Panel, type Flash } from '../ui';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Flash & { show?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const alerts = await listAlerts(ctx, staff);
  await audit(ctx, staff, 'view.alerts');
  const q = await searchParams;
  const show = ['overdue', 'unclaimed', 'mine', 'high', 'unassigned'].includes(q.show ?? '') ? q.show! : 'all';
  return (
    <>
      <Message {...q} />
      <PageHead icon={Bell} title={`Alerts (${alerts.length})`} sub="Everyone who needs a follow-up, most urgent first" />
      <div className="cols main-rail">
        <Panel icon={Bell} title="Open alerts">
          <AlertTable alerts={alerts} staff={staff} now={ctx.now()} initial={show} />
        </Panel>
        <Panel icon={Bell} title="Who first?">
          <Triage enabled={aiEnabled()} />
        </Panel>
      </div>
    </>
  );
}
