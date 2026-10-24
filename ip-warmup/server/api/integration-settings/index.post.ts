import { z } from 'zod'
import { prisma } from '../../lib/prisma'
import { encryptSecret } from '../../lib/secrets'

const schema = z.object({
  key: z.string().min(1),
  value: z.string().min(1),
  isSecret: z.boolean(),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const { key, value, isSecret } = parsed.data
  const storedValue = isSecret ? encryptSecret(value) : value

  await prisma.integrationSetting.upsert({
    where: { key },
    update: { value: storedValue, isSecret },
    create: { key, value: storedValue, isSecret },
  })

  return { ok: true }
})
