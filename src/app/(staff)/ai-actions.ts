'use server';

// AI helpers for staff. Each one signs the caller in first, and returns text for the screen to show.
// Nothing here saves or sends anything: staff read it, edit it, and decide.
import { draftCloseNote, suggestNextSteps, suggestWording, summarizePerson } from '@/server/ai';
import { getCtx } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { UserError } from '@/server/staff';

export type AiResult = { text?: string; steps?: string[]; error?: string };

async function run(work: (ctx: ReturnType<typeof getCtx>, staff: Awaited<ReturnType<typeof requireStaff>>) => Promise<AiResult>): Promise<AiResult> {
  const staff = await requireStaff();
  try {
    return await work(getCtx(), staff);
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    console.error('[anchor] AI action failed:', (e as Error).message);
    return { error: 'Something went wrong. Try again.' };
  }
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

export async function aiNextSteps(alertId: number): Promise<AiResult> {
  return run(async (ctx, staff) => ({ steps: await suggestNextSteps(ctx, staff, num(alertId)) }));
}

export async function aiCloseNote(alertId: number, choices: string[], extra: string): Promise<AiResult> {
  return run(async (ctx, staff) => ({
    text: await draftCloseNote(ctx, staff, num(alertId), Array.isArray(choices) ? choices.map(String).slice(0, 12) : [], String(extra ?? '').slice(0, 300)),
  }));
}

export async function aiWording(key: string, current: string, instruction: string): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await suggestWording(ctx, staff, String(key), String(current ?? '').slice(0, 1000), String(instruction ?? '').slice(0, 300)) }));
}

export async function aiSummary(personId: number): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await summarizePerson(ctx, staff, num(personId)) }));
}
