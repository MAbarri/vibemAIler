import { parseRecipients, chunk } from '../../../utils/csv'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const list = await prisma.list.findUnique({ where: { id } })
  if (!list) throw createError({ statusCode: 404, statusMessage: 'List not found' })

  const body = await readBody<{ content?: string }>(event)
  const content = body.content || ''
  const recipients = parseRecipients(content)
  if (recipients.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'No valid email addresses found in the uploaded content' })
  }

  // Cross-check against the global suppression list so newly-uploaded
  // recipients who already unsubscribed elsewhere are flagged immediately,
  // rather than only being caught the first time a campaign tries to send.
  // Chunked the same way as the insert below — a single IN (...) built from
  // every uploaded email at once doesn't scale to large lists (risks hitting
  // Postgres's bind-parameter limits, or just being slow).
  const uniqueLowerEmails = Array.from(new Set(recipients.map(r => r.email.toLowerCase())))
  const suppressedSet = new Set<string>()
  for (const batch of chunk(uniqueLowerEmails, 5000)) {
    const suppressed = await prisma.emailPreference.findMany({
      where: { unsubscribed: true, email: { in: batch } },
      select: { email: true }
    })
    for (const s of suppressed) suppressedSet.add(s.email)
  }

  let inserted = 0
  let duplicatesSkipped = 0
  let alreadyUnsubscribed = 0
  const now = new Date()
  for (const batch of chunk(recipients, 5000)) {
    // Counted against every attempted email in this batch, not just the ones
    // that end up actually inserted below — this answers "how many of the
    // emails you just uploaded are on the suppression list", which is true
    // regardless of whether the row was a fresh insert or already existed.
    alreadyUnsubscribed += batch.filter(r => suppressedSet.has(r.email.toLowerCase())).length

    const result = await prisma.listRecipient.createMany({
      data: batch.map((r) => {
        const isSuppressed = suppressedSet.has(r.email.toLowerCase())
        return {
          listId: id,
          email: r.email,
          ...(r.name ? { name: r.name } : {}),
          ...(isSuppressed ? { unsubscribed: true, unsubscribedAt: now } : {})
        }
      }),
      // A recipient can only appear once per list (unique constraint) —
      // skip rows that are already there instead of erroring, so a
      // retried/resumed upload of the same file only adds what's missing.
      skipDuplicates: true
    })
    inserted += result.count
    duplicatesSkipped += batch.length - result.count
  }

  await prisma.list.update({ where: { id }, data: { updatedAt: new Date() } })

  return { inserted, alreadyUnsubscribed, duplicatesSkipped }
})
