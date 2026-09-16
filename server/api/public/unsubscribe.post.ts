import { EMAIL_RE } from '../../utils/csv'

// Public, unauthenticated. The unsubscribe/preferences pages ask the visitor
// to type their own email — no per-recipient secure token, by design (see
// the plan discussion): simple and matches a standard "type your email to
// unsubscribe" flow. Worst case of someone typing an email that isn't
// theirs is that address just stops receiving campaigns, which is low-harm.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ email?: string }>(event)
  const email = (body.email || '').trim().toLowerCase()
  if (!email || !EMAIL_RE.test(email)) {
    throw createError({ statusCode: 400, statusMessage: 'A valid email address is required' })
  }

  const now = new Date()

  await prisma.emailPreference.upsert({
    where: { email },
    create: { email, unsubscribed: true, unsubscribedAt: now },
    update: { unsubscribed: true, unsubscribedAt: now }
  })

  // Global: flag every ListRecipient row for this email across every list,
  // not just whichever list the triggering campaign happened to use, so it's
  // honored everywhere from now on (also used as the fast send-time filter).
  await prisma.listRecipient.updateMany({
    where: { email: { equals: email, mode: 'insensitive' } },
    data: { unsubscribed: true, unsubscribedAt: now }
  })

  return { ok: true, email }
})
