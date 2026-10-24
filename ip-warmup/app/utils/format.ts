/**
 * Deterministic date formatting for SSR+hydration. Plain `toLocaleString()`
 * depends on the server process's default locale, which can differ from the
 * browser's, causing a hydration text mismatch - Vue then has to discard and
 * redo that part of the DOM, which is what caused the overlapping/stale UI
 * (and, cascading from the mismatch, the sidebar losing reactivity).
 * Always pass an explicit locale + timeZone so server and client agree.
 */
export function formatDateTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)
}
