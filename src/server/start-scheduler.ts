import { getCtx } from './runtime';
import { singleFlight } from './scheduler';
import { runScheduled } from './scheduled';

const holder = globalThis as unknown as { anchorSweep?: ReturnType<typeof setInterval> };

export function startScheduler(seconds: number) {
  if (holder.anchorSweep) return; // one timer per server process, even across reloads
  const run = singleFlight(() => runScheduled(getCtx()));
  holder.anchorSweep = setInterval(() => {
    // Never log message text or phone numbers, so only the error type is recorded.
    run().catch((e) => console.error('Timed alerts failed:', e instanceof Error ? e.name : 'unknown error'));
  }, seconds * 1000);
  holder.anchorSweep.unref?.();
  console.log(`Timed alerts run every ${seconds} seconds.`);
}
