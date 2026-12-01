// Next.js calls register() once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const seconds = Number(process.env.SWEEP_INTERVAL_SECONDS ?? 60);
    // Serverless hosts do not keep a process alive; there, call /api/cron/sweep from their scheduler.
    if (!(seconds >= 10) || process.env.VERCEL) return;
    if (!process.env.DATABASE_URL || !process.env.PLAN_SECRET) return;
    const { startScheduler } = await import('./server/start-scheduler');
    startScheduler(seconds);
  }
}
