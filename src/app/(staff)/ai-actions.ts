'use server';

// AI helpers for staff. Each one signs the caller in first, and returns text for the screen to show.
// Nothing here saves or sends anything: staff read it, edit it, and decide.
import {
  draftCaseCloseNote, draftCloseNote, draftNoteEntry, handoffNote, outcomePatterns, spanishPreview, suggestCaseManager, suggestNextSteps, suggestProviders, suggestReply,
  suggestWording, summarizePerson, triageAlerts, weeklyBrief, type NextStep, type Ranked,
} from '@/server/ai';
import { addNote } from '@/server/notes';
import { applyNextStep, sendApprovedReply } from '@/server/replies';
import { ctxFor } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { claimAlert, UserError } from '@/server/staff';

export type AiResult = {
  text?: string; steps?: string[]; error?: string;
  ranked?: Ranked[];
  options?: { personId: number; steps: NextStep[] };
  pick?: { id: number; name: string; reason: string };
  picks?: { id: number; name: string; reason: string }[];
  reply?: { key: string; label: string; sample: string; reason: string };
};

async function run(work: (ctx: ReturnType<typeof ctxFor>, staff: Awaited<ReturnType<typeof requireStaff>>) => Promise<AiResult>): Promise<AiResult> {
  const staff = await requireStaff();
  try {
    return await work(ctxFor(staff), staff);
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
  return run(async (ctx, staff) => ({ options: await suggestNextSteps(ctx, staff, num(alertId)) }));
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

export async function aiTriage(): Promise<AiResult> {
  return run(async (ctx, staff) => ({ ranked: await triageAlerts(ctx, staff) }));
}

export async function aiCaseManager(personId: number): Promise<AiResult> {
  return run(async (ctx, staff) => {
    const r = await suggestCaseManager(ctx, staff, num(personId));
    return { pick: { id: r.staffId, name: r.name, reason: r.reason } };
  });
}

export async function aiProviders(personId: number): Promise<AiResult> {
  return run(async (ctx, staff) => ({ picks: (await suggestProviders(ctx, staff, num(personId))).map((p) => ({ id: p.providerId, name: p.name, reason: p.reason })) }));
}

export async function aiReply(alertId: number): Promise<AiResult> {
  return run(async (ctx, staff) => ({ reply: await suggestReply(ctx, staff, num(alertId)) }));
}

export async function aiHandoff(personId: number): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await handoffNote(ctx, staff, num(personId)) }));
}

export async function aiWeeklyBrief(): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await weeklyBrief(ctx, staff) }));
}

export async function aiPatterns(): Promise<AiResult> {
  return run(async (ctx, staff) => ({ steps: await outcomePatterns(ctx, staff) }));
}

export async function aiSpanish(key: string, current: string): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await spanishPreview(ctx, staff, String(key), String(current ?? '').slice(0, 1000)) }));
}

// ---- Doing what an AI suggestion offers. Each is something staff could already do by hand. -------------------

export async function aiApplyStep(alertId: number, kind: string, key: string, text: string): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await applyNextStep(ctx, staff, num(alertId), String(kind), String(key ?? ''), String(text ?? '').slice(0, 600)) }));
}

export async function aiSendReply(alertId: number, key: string): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await sendApprovedReply(ctx, staff, num(alertId), String(key)) }));
}

/** Saves AI-drafted text as a note on a person's record, marked as AI-assisted. */
export async function aiSaveNote(personId: number, text: string): Promise<AiResult> {
  return run(async (ctx, staff) => {
    await addNote(ctx, staff, num(personId), String(text ?? ''), 'ai');
    return { text: 'Saved as a note on their record.' };
  });
}

export async function aiClaim(alertId: number): Promise<AiResult> {
  return run(async (ctx, staff) => {
    const ok = await claimAlert(ctx, staff, num(alertId));
    if (!ok) throw new UserError('Someone else already has it, or it is already started.');
    return { text: 'You are on it.' };
  });
}

export async function aiNoteDraft(personId: number, rough: string): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await draftNoteEntry(ctx, staff, num(personId), String(rough ?? '').slice(0, 800)) }));
}

export async function aiCaseCloseNote(personId: number, reason: string, rough: string): Promise<AiResult> {
  return run(async (ctx, staff) => ({ text: await draftCaseCloseNote(ctx, staff, num(personId), String(reason ?? ''), String(rough ?? '').slice(0, 800)) }));
}
