import { parseRecipients, chunk } from '../../utils/csv'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: string, content?: string }>(event)
  const name = (body.name || '').trim()
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })

  const list = await prisma.list.create({ data: { name } })

  let inserted = 0
  if (body.content && body.content.trim()) {
    const recipients = parseRecipients(body.content)
    for (const batch of chunk(recipients, 5000)) {
      const result = await prisma.listRecipient.createMany({
        data: batch.map(r => ({ listId: list.id, email: r.email, ...(r.name ? { name: r.name } : {}) })),
        // The pasted content itself could contain a duplicate line — skip
        // rather than error, consistent with the CSV upload endpoint.
        skipDuplicates: true
      })
      inserted += result.count
    }
  }

  return { id: list.id, name: list.name, count: inserted }
})
