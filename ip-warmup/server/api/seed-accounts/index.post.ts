import { z } from 'zod'
import { prisma } from '../../lib/prisma'
import { encryptSecret } from '../../lib/secrets'

const schema = z.object({
  provider: z.enum(['gmail_workspace', 'outlook']),
  address: z.string().email(),
  credentialsRef: z.string().min(1, 'A label for where this credential is documented is required'),
  secret: z.string().optional(),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const existing = await prisma.seedAccount.findUnique({ where: { address: parsed.data.address } })
  if (existing) {
    throw createError({ statusCode: 409, statusMessage: 'This seed account already exists' })
  }

  const { secret, ...rest } = parsed.data

  const account = await prisma.seedAccount.create({
    data: { ...rest, encryptedSecret: secret ? encryptSecret(secret) : null },
  })
  const { encryptedSecret, ...safe } = account
  return { ...safe, hasSecret: Boolean(encryptedSecret) }
})
