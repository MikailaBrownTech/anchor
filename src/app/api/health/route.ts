import { NextResponse } from 'next/server';
import { sql } from '@/db/client';

export const dynamic = 'force-dynamic';

// Reports app and database status. Never returns or logs personal data.
export async function GET() {
  try {
    await sql`select 1`;
    return NextResponse.json({ ok: true, db: 'up' });
  } catch {
    return NextResponse.json({ ok: false, db: 'down' }, { status: 503 });
  }
}
