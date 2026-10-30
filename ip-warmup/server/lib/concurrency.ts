/**
 * Runs `fn` over `items` with at most `limit` calls in flight at once - a
 * plain-Node concurrency limiter (no extra dependency like p-limit), used
 * by server/jobs/seed-placement-poll.ts to cap how many simultaneous IMAP
 * connections hit Gmail/Outlook at once when polling thousands of seed
 * mailboxes, specifically to avoid tripping mass-simultaneous-login abuse
 * detection.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0

  async function worker() {
    for (;;) {
      const current = next++
      if (current >= items.length) return
      results[current] = await fn(items[current]!, current)
    }
  }

  const workerCount = Math.max(1, Math.min(limit, items.length))
  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  return results
}
