/**
 * Shared logic for both the one-click (POST, RFC 8058) and manual-click
 * (GET, human opens the link) unsubscribe paths - server/api/public/unsubscribe.*.
 */
import { prisma } from './prisma'
import { verifyUnsubscribeToken } from './mailer'

export interface UnsubscribeParams {
  job?: string | null
  email?: string | null
  token?: string | null
}

export type UnsubscribeResult =
  | { ok: true; email: string }
  | { ok: false; reason: 'missing_params' | 'invalid_token' }

export async function processUnsubscribe(params: UnsubscribeParams): Promise<UnsubscribeResult> {
  const { job, email, token } = params
  if (!job || !email || !token) {
    return { ok: false, reason: 'missing_params' }
  }
  if (!verifyUnsubscribeToken(token, job, email)) {
    return { ok: false, reason: 'invalid_token' }
  }

  const normalizedEmail = email.trim().toLowerCase()
  const now = new Date()

  await prisma.suppressionList.upsert({
    where: { recipient: normalizedEmail },
    create: { recipient: normalizedEmail, reason: 'unsubscribe' },
    update: { reason: 'unsubscribe', createdAt: now },
  })

  return { ok: true, email: normalizedEmail }
}
