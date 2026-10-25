import { z } from 'zod'
import { prisma } from '../../../lib/prisma'

const schema = z.object({
  name: z.string().min(1).optional(),
  subject: z.string().min(1).optional(),
  subjectVariants: z.array(z.string().min(1)).optional(),
  fromName: z.string().min(1).optional(),
  fromEmail: z.string().email().optional(),
  replyTo: z.string().email().optional().or(z.literal('')),
  bodyHtml: z.string().min(1).optional(),
  bodyHtmlVariants: z.array(z.string().min(1)).optional(),
  bodyText: z.string().optional().or(z.literal('')),
  bodyTextVariants: z.array(z.string().min(1)).optional(),
  listUnsubscribeMailto: z.string().email().optional().or(z.literal('')),
  listUnsubscribeUrl: z.string().url().optional().or(z.literal('')),
  audienceTier: z.coerce.number().int().min(1).max(3).optional(),
  recipientListId: z.coerce.number().int().optional().nullable(),
  status: z.enum(['draft', 'active', 'archived']).optional(),
})

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid campaign id' })
  }

  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const { replyTo, bodyText, listUnsubscribeMailto, listUnsubscribeUrl, recipientListId, ...rest } = parsed.data
  const data: Record<string, unknown> = { ...rest }
  if (replyTo !== undefined) data.replyTo = replyTo || null
  if (bodyText !== undefined) data.bodyText = bodyText || null
  if (listUnsubscribeMailto !== undefined) data.listUnsubscribeMailto = listUnsubscribeMailto || null
  if (listUnsubscribeUrl !== undefined) data.listUnsubscribeUrl = listUnsubscribeUrl || null
  if (recipientListId !== undefined) data.recipientListId = recipientListId || null

  return prisma.campaign.update({ where: { id }, data })
})
