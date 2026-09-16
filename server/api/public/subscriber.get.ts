import { EMAIL_RE } from '../../utils/csv'

// Public, unauthenticated (see the /api/public/ exclusion in server/middleware/auth.ts).
// Used by both /unsubscribe and /preferences pages to look up a visitor's
// current status after they type in their own email.
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const email = typeof query.email === 'string' ? query.email.trim().toLowerCase() : ''
  if (!email || !EMAIL_RE.test(email)) {
    throw createError({ statusCode: 400, statusMessage: 'A valid email address is required' })
  }

  const record = await prisma.emailPreference.findUnique({ where: { email } })

  return {
    email,
    unsubscribed: record?.unsubscribed ?? false,
    preferences: (record?.preferences as Record<string, unknown>) ?? {}
  }
})
