import { parseCredentials, chunk } from '../../../utils/csv'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const senderList = await prisma.senderList.findUnique({ where: { id } })
  if (!senderList) throw createError({ statusCode: 404, statusMessage: 'Sender list not found' })

  const body = await readBody<{ content?: string }>(event)
  const creds = parseCredentials(body.content || '')
  if (creds.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'No valid credentials found (expected email,username,display_name,password per line)' })
  }

  let inserted = 0
  for (const batch of chunk(creds, 2000)) {
    await prisma.senderCredential.createMany({
      data: batch.map(c => ({ senderListId: id, ...c }))
    })
    inserted += batch.length
  }

  await prisma.senderList.update({ where: { id }, data: { updatedAt: new Date() } })

  return { inserted }
})
