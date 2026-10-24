/**
 * All "which day" bucketing (warmup_state.date, today's quota, dashboard
 * totals) must use UTC day boundaries consistently, not server-local time.
 * `new Date().setHours(0,0,0,0)` depends on the server process's local
 * timezone, which caused a real bug: rows written by one code path didn't
 * line up with "today" as read by another, so campaign dispatch found zero
 * quota despite warmup_state clearly showing volume available.
 */
export function utcDayStart(date: Date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

export function utcDayAfter(date: Date): Date {
  const next = new Date(date)
  next.setUTCDate(next.getUTCDate() + 1)
  return next
}
