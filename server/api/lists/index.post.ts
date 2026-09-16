import { parseEmailList, chunk } from '../../utils/csv'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: string, content?: string }>(event)
  const name = (body.name || '').trim()
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })

  const list = await prisma.list.create({ data: { name } })

  let inserted = 0
  if (body.content && body.content.trim()) {
    const emails = parseEmailList(body.content)
    for (const batch of chunk(emails, 5000)) {
      await prisma.listRecipient.createMany({
        data: batch.map(email => ({ listId: list.id, email }))
      })
      inserted += batch.length
    }
  }

  return { id: list.id, name: list.name, count: inserted }
})
