import Link from 'next/link';
import { Check, History, MessageSquare } from 'lucide-react';
import { fmtWhen } from '@/lib/time';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { audit, canManage } from '@/server/staff';
import { fill, listTemplates, MAX_LENGTH } from '@/server/templates';
import { approveWording, saveTemplate } from '../actions';
import { FilterList } from '../filter-list';
import { cap, Message, PageHead, Panel, type Flash } from '../ui';
import { aiEnabled } from '@/server/ai';
import { AiWordingBox } from '../ai-helpers';

export const dynamic = 'force-dynamic';

// Made-up values, only to show what a text will look like.
const SAMPLE = {
  staff_status: 'Staff are open until 4:00 PM today.', contact_line: 'A person will contact you soon.', link: '[plan link]',
  when: 'Tue, Dec 8, 10:00 AM', what: 'a phone call', times: '1) Tue 10:00 AM  2) Wed 8:00 AM', reply_instruction: 'Reply 1 or 2',
  retry_note: '', call_phone: 'Call 2165550101. ',
};

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<Flash & { m?: string }> }) {
  const staff = await requireStaff();
  const ctx = getCtx();
  const list = await listTemplates(ctx, staff);
  await audit(ctx, staff, 'view.templates');
  const manager = canManage(staff);
  const approvedCount = list.filter((t) => t.approved).length;
  const q = await searchParams;
  const t = list.find((x) => x.key === q.m) ?? list.find((x) => x.drafts.length > 0) ?? list[0];
  const current = t.approved?.body ?? t.builtIn;
  const status = t.approved ? `Approved v${t.approved.version}` : 'Built-in, not yet approved';

  return (
    <>
      <Message {...q} />
      <PageHead
        icon={MessageSquare}
        title="Text messages"
        sub={`${approvedCount} of ${list.length} have a program manager's approval. Anyone on staff can suggest wording; it is used only after a program manager approves it.`}
      />
      <div className="cols split">
        <Panel icon={MessageSquare} title="Message library">
          <div className="list tall">
            <FilterList
              label="Search messages"
              empty="No messages."
              filters={[{ id: 'waiting', label: 'Waiting' }, { id: 'approved', label: 'Approved' }, { id: 'builtin', label: 'Not approved' }]}
              items={list.map((x) => {
                const body = fill(x.approved?.body ?? x.builtIn, SAMPLE);
                return {
                  id: x.key,
                  search: `${x.label} ${body}`,
                  tags: [x.approved ? 'approved' : 'builtin', ...(x.drafts.length ? ['waiting'] : [])],
                  node: (
                    <Link className="item" href={`/templates?m=${x.key}`} scroll={false} aria-current={x.key === t.key ? 'page' : undefined}>
                      <b>{x.label}</b>
                      <span className="muted clip">{body}</span>
                      <span className="tags">
                        <span className={`tag ${x.approved ? 'good' : 'warn'}`}>{x.approved ? `Approved v${x.approved.version}` : 'Not approved'}</span>
                        {x.drafts.length > 0 && <span className="tag hot">{x.drafts.length} waiting</span>}
                      </span>
                    </Link>
                  ),
                };
              })}
            />
          </div>
        </Panel>

        {/* The key empties the editor when another message is picked. */}
        <div key={t.key}>
          <section className="card">
            <div className="panelhead">
              <h2>{t.label}</h2>
              <span className={`tag ${t.approved ? 'good' : 'warn'}`}>{status}</span>
            </div>
            <div className="cols two">
              <div>
                <h3>Current wording, as sent (sample values)</h3>
                <div className="wording">{fill(current, SAMPLE)}</div>
                {manager && !t.approved && (
                  <form action={approveWording}>
                    <input type="hidden" name="key" value={t.key} />
                    <button className="alt"><Check aria-hidden size={18} /> Approve current wording</button>
                  </form>
                )}
                <details>
                  <summary>Built-in wording</summary>
                  <p className="muted">{t.builtIn}</p>
                  {manager && t.approved && t.approved.body !== t.builtIn && (
                    <form action={approveWording}><input type="hidden" name="key" value={t.key} /><button className="alt">Go back to built-in wording</button></form>
                  )}
                </details>
              </div>
              <form action={saveTemplate}>
                <input type="hidden" name="key" value={t.key} />
                <AiWordingBox key={current} keyName={t.key} start={current} max={MAX_LENGTH} enabled={aiEnabled()} />
                <p className="muted">
                  Keep words in {'{braces}'} and reply words such as HELP. Never name a service or place. Use plain words.
                </p>
                <p><button>Save draft</button></p>
              </form>
            </div>
          </section>

          {t.drafts.length > 0 && (
            <Panel icon={Check} title="Waiting for approval">
              {t.drafts.map((d) => (
                <div key={d.id} className="draft">
                  <b>Draft v{d.version}</b> <span className="muted">by {d.by ?? 'staff'} · {fmtWhen(d.createdAt)}</span>
                  <div className="wording">{fill(d.body, SAMPLE)}</div>
                  {manager ? (
                    <form action={approveWording}>
                      <input type="hidden" name="key" value={t.key} /><input type="hidden" name="templateId" value={d.id} />
                      <button><Check aria-hidden size={18} /> Approve and use this</button>
                    </form>
                  ) : <p className="muted">A program manager has to approve it.</p>}
                </div>
              ))}
            </Panel>
          )}

          <Panel icon={History} title={`Version history (${t.versions.length})`}>
            {t.versions.length === 0 ? <p className="muted">No changes yet.</p> : (
              <div className="scroll">
                <table>
                  <thead><tr><th>Version</th><th>Status</th><th>Wording</th><th>Written</th><th>By</th></tr></thead>
                  <tbody>
                    {t.versions.map((v) => (
                      <tr key={v.id}>
                        <td>v{v.version}</td>
                        <td><span className={`tag ${v.status === 'approved' ? 'good' : v.status === 'draft' ? 'warn' : ''}`}>{cap(v.status)}</span></td>
                        <td>{v.body}</td>
                        <td>{fmtWhen(v.createdAt)}</td>
                        <td>{v.by ?? 'staff'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
