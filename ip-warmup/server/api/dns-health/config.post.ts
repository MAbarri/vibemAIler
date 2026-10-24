import { z } from 'zod'
import { prisma } from '../../lib/prisma'

const schema = z.object({
  domain: z.string().min(1),
  dkimSelectors: z.array(z.string().min(1)).min(1, 'At least one DKIM selector is required'),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const existing = await prisma.dnsConfigTarget.findUnique({ where: { domain: parsed.data.domain } })
  if (existing) {
    throw createError({ statusCode: 409, statusMessage: 'This domain is already configured' })
  }

  return prisma.dnsConfigTarget.create({ data: parsed.data })
})
