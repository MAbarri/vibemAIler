export default defineEventHandler(async (event) => {
  const path = event.path || ''
  if (!path.startsWith('/api/')) return
  if (path.startsWith('/api/auth/')) return
  // Backs the public /unsubscribe and /preferences pages — visited by
  // recipients, who obviously have no login/session.
  if (path.startsWith('/api/public/')) return

  await requireUserSession(event)
})
