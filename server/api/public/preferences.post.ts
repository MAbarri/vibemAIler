import { EMAIL_RE } from '../../utils/csv'

// Public, unauthenticated. Saves arbitrary preference keys as a shallow
// merge into EmailPreference.preferences (JSON) — kept flexible since the
// actual set of preferences isn't fixed yet (currently just
// `reducedFrequency`, but new ones can be added without a migration).
export default defineEventHandler(async (event) => {
  const body = await readBody<{ email?: string, preferences?: Record<string, unknown> }>(event)
  const email = (body.email || '').trim().toLowerCase()
  if (!email || !EMAIL_RE.test(email)) {
    throw createError({ statusCode: 400, statusMessage: 'A valid email address is required' })
  }
  const incoming = body.preferences && typeof body.preferences === 'object' ? body.preferences : {}

  const existing = await prisma.emailPreference.findUnique({ where: { email } })
  const merged = { ...(existing?.preferences as Record<string, unknown> ?? {}), ...incoming }

  await prisma.emailPreference.upsert({
    where: { email },
    create: { email, preferences: merged as object },
    update: { preferences: merged as object }
  })

  return { ok: true, email, preferences: merged }
})
