/** Fails with a named error instead of waiting for the host to cut a stuck request off after five minutes. */
export async function withTimeout<T>(label: string, work: PromiseLike<T>, ms = 10_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${ms / 1000}s: ${label}`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A fetch that gives up after `ms`, so a stuck call to another service cannot hold a page open. */
export const fetchWithTimeout = (ms = 10_000): typeof fetch => (input, init) =>
  fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(ms) });
