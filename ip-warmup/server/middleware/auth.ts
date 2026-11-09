// Protects every API route behind a real login - added after this app's API
// was found with zero authentication, being actively probed/exploited
// directly against the origin server (see server/api/auth/login.post.ts for
// context). Mirrors vibemAIler's identical server/middleware/auth.ts.
export default defineEventHandler(async (event) => {
  const path = event.path || ''
  if (!path.startsWith('/api/')) return
  if (path.startsWith('/api/auth/')) return
  // Pushed to by scripts/pmta-log-shipper.sh running on the PMTA box, not a
  // logged-in browser - protected by its own x-ingest-key header check
  // instead (server/api/ingest/pmta-log.post.ts).
  if (path.startsWith('/api/ingest/')) return

  await requireUserSession(event)
})
