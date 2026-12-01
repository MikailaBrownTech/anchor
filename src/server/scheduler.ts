// Runs the timed alerts without anyone opening the caseload. Two ways in: an in-process timer
// (src/instrumentation.ts) for a normal long-running server, and /api/cron/sweep for an outside scheduler.
import { timingSafeEqual } from 'node:crypto';

/** True only for "Bearer <CRON_SECRET>". With no secret, or a short one, the endpoint stays closed. */
export function authorizedCron(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(header ?? '');
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Wraps a job so a slow run is never overlapped by the next one. Resolves false if it was skipped. */
export function singleFlight(job: () => Promise<unknown>) {
  let running = false;
  return async (): Promise<boolean> => {
    if (running) return false;
    running = true;
    try {
      await job();
      return true;
    } finally {
      running = false;
    }
  };
}
