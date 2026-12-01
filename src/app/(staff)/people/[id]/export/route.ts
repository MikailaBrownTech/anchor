import { exportPerson } from '@/server/retention';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { UserError } from '@/server/staff';

export const dynamic = 'force-dynamic';

// Route handlers do not run layouts, so this checks sign-in itself.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response('Not found', { status: 404 });
  try {
    const data = await exportPerson(getCtx(), staff, id);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="person-${id}.json"`,
        'cache-control': 'no-store',
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: 403 });
    throw e;
  }
}
