import { z } from 'zod'
import { prisma } from '../../../lib/prisma'
import { encryptSecret } from '../../../lib/secrets'
import { invalidateTransporter } from '../../../lib/mailer'

const updateIpSchema = z.object({
  hostname: z.string().min(1).optional(),
  cohort: z.coerce.number().int().min(0).optional(),
  /// PowerMTA VirtualMTA SMTP sending credentials (server/lib/mailer.ts).
  /// smtpPassword is plaintext in the request, encrypted before storage -
  /// omit it to leave an already-configured password unchanged.
  smtpHost: z.string().min(1).optional().or(z.literal('')),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpUsername: z.string().min(1).optional().or(z.literal('')),
  smtpPassword: z.string().min(1).optional(),
  vmtaName: z.string().min(1).optional().or(z.literal('')),
})

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid IP id' })
  }

  const body = await readBody(event)
  const parsed = updateIpSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 422,
      statusMessage: 'Validation failed',
      data: parsed.error.flatten(),
    })
  }

  const { smtpPassword, ...rest } = parsed.data
  const data: Record<string, unknown> = { ...rest }
  if (smtpPassword) {
    data.smtpPasswordEncrypted = encryptSecret(smtpPassword)
  }
  // Empty string means "clear this field" for the optional string fields.
  if (data.smtpHost === '') data.smtpHost = null
  if (data.smtpUsername === '') data.smtpUsername = null
  if (data.vmtaName === '') data.vmtaName = null

  const updated = await prisma.ipPool.update({ where: { id }, data, omit: { smtpPasswordEncrypted: true } })
  invalidateTransporter(id)

  return { ...updated, smtpConfigured: !!(updated.smtpHost && updated.smtpPort && updated.smtpUsername) }
})
