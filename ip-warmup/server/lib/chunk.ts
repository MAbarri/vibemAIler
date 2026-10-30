/** Splits an array into fixed-size chunks, for batched DB inserts (same
 *  utility vibemAIler's server/utils/csv.ts has, used here for bulk seed
 *  account import at ~4,000-row scale). */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size))
  }
  return out
}
