import { parseCredentials, chunk } from '../../utils/csv'

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    name?: string
    content?: string
    smtpHost?: string
    smtpPort?: number
    smtpSecure?: boolean
  }>(event)
  const name = (body.name || '').trim()
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })

  const data: { name: string, smtpHost?: string, smtpPort?: number, smtpSecure?: boolean } = { name }
  if (body.smtpHost !== undefined && body.smtpHost.trim()) data.smtpHost = body.smtpHost.trim()
  if (body.smtpPort !== undefined) data.smtpPort = Number(body.smtpPort)
  if (body.smtpSecure !== undefined) data.smtpSecure = !!body.smtpSecure

  const senderList = await prisma.senderList.create({ data })

  let inserted = 0
  if (body.content && body.content.trim()) {
    const creds = parseCredentials(body.content)
    for (const batch of chunk(creds, 2000)) {
      await prisma.senderCredential.createMany({
        data: batch.map(c => ({ senderListId: senderList.id, ...c }))
      })
      inserted += batch.length
    }
  }

  return { id: senderList.id, name: senderList.name, count: inserted }
})
