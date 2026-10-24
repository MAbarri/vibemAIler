import { z } from 'zod'
import { prisma } from '../../lib/prisma'

const schema = z.object({
  name: z.string().min(1),
  subject: z.string().min(1),
  subjectVariants: z.array(z.string().min(1)).default([]),
  fromName: z.string().min(1),
  fromEmail: z.string().email(),
  bodyHtml: z.string().min(1),
  listUnsubscribeMailto: z.string().email().optional().or(z.literal('')),
  listUnsubscribeUrl: z.string().url().optional().or(z.literal('')),
  audienceTier: z.coerce.number().int().min(1).max(3),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const { listUnsubscribeMailto, listUnsubscribeUrl, ...rest } = parsed.data

  return prisma.campaign.create({
    data: {
      ...rest,
      listUnsubscribeMailto: listUnsubscribeMailto || null,
      listUnsubscribeUrl: listUnsubscribeUrl || null,
    },
  })
})
