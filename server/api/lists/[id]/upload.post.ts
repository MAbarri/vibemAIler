import { parseEmailList, chunk } from '../../../utils/csv'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const list = await prisma.list.findUnique({ where: { id } })
  if (!list) throw createError({ statusCode: 404, statusMessage: 'List not found' })

  const body = await readBody<{ content?: string }>(event)
  const content = body.content || ''
  const emails = parseEmailList(content)
  if (emails.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'No valid email addresses found in the uploaded content' })
  }

  // Cross-check against the global suppression list so newly-uploaded
  // recipients who already unsubscribed elsewhere are flagged immediately,
  // rather than only being caught the first time a campaign tries to send.
  const suppressed = await prisma.emailPreference.findMany({
    where: { unsubscribed: true, email: { in: Array.from(new Set(emails.map(e => e.toLowerCase()))) } },
    select: { email: true }
  })
  const suppressedSet = new Set(suppressed.map(s => s.email))

  let inserted = 0
  let alreadyUnsubscribed = 0
  const now = new Date()
  for (const batch of chunk(emails, 5000)) {
    await prisma.listRecipient.createMany({
      data: batch.map((email) => {
        const isSuppressed = suppressedSet.has(email.toLowerCase())
        if (isSuppressed) alreadyUnsubscribed++
        return {
          listId: id,
          email,
          ...(isSuppressed ? { unsubscribed: true, unsubscribedAt: now } : {})
        }
      })
    })
    inserted += batch.length
  }

  await prisma.list.update({ where: { id }, data: { updatedAt: new Date() } })

  return { inserted, alreadyUnsubscribed }
})
