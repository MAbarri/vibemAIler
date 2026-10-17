import { createHmac, timingSafeEqual } from 'node:crypto'
import { getSinkWebhookSecret } from '../../utils/appSettings'
import { extractTrackingToken } from '../../utils/trackingSync'

// Public, unauthenticated by construction: this lives under server/routes/
// (not server/api/), so the /api/* auth middleware doesn't apply — Sink
// can't participate in a session/cookie login anyway. Authenticity is
// instead verified via the `webhook-signature` HMAC header Sink sends (see
// the Sink fork's server/utils/webhook.ts:signWebhook, which this mirrors).

function decodeSecret(secret: string): Buffer {
  if (!secret.startsWith('whsec_')) throw new Error('invalid webhook secret format')
  return Buffer.from(secret.slice('whsec_'.length), 'base64')
}

function isValidSignature(id: string, timestamp: string, rawBody: string, signatureHeader: string, secret: string): boolean {
  const key = decodeSecret(secret)
  const expected = `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64')}`
  const expectedBuf = Buffer.from(expected)
  const actualBuf = Buffer.from(signatureHeader)
  if (expectedBuf.length !== actualBuf.length) return false
  return timingSafeEqual(expectedBuf, actualBuf)
}

interface SinkLinkClickedPayload {
  event: string
  data: {
    click: { query?: string }
    link: { slug: string }
  }
}

export default defineEventHandler(async (event) => {
  const rawBody = (await readRawBody(event, 'utf8')) || ''

  const secret = await getSinkWebhookSecret()
  if (secret) {
    const id = getHeader(event, 'webhook-id') || ''
    const timestamp = getHeader(event, 'webhook-timestamp') || ''
    const signature = getHeader(event, 'webhook-signature') || ''
    let valid = false
    try {
      valid = !!id && !!timestamp && !!signature && isValidSignature(id, timestamp, rawBody, signature, secret)
    } catch {
      valid = false
    }
    if (!valid) {
      throw createError({ statusCode: 401, statusMessage: 'Invalid webhook signature' })
    }
  }
  // If no secret is configured yet, deliveries are accepted unverified —
  // matches the "not configured" state of every other integration on the
  // Settings page (best-effort, operator hasn't finished setup yet) rather
  // than silently dropping all opens/clicks.

  try {
    const payload = JSON.parse(rawBody) as SinkLinkClickedPayload
    if (payload?.event !== 'link.clicked') return { ok: true }

    const slug = payload.data?.link?.slug
    const query = payload.data?.click?.query
    if (!slug || !query) return { ok: true }

    const token = extractTrackingToken(query)
    if (!token) return { ok: true }

    const trackedLink = await prisma.campaignTrackedLink.findFirst({ where: { sinkSlug: slug } })
    if (!trackedLink) return { ok: true }

    const send = await prisma.emailSend.findUnique({ where: { token } })
    // The token must belong to the same campaign the slug was provisioned
    // for — a token accidentally reused/guessed across campaigns should
    // never move another campaign's counters.
    if (!send || send.campaignId !== trackedLink.campaignId) return { ok: true }

    if (trackedLink.kind === 'OPEN') {
      const isFirstOpen = !send.openedAt
      await prisma.emailSend.update({
        where: { id: send.id },
        data: { openedAt: send.openedAt ?? new Date(), openCount: { increment: 1 } }
      })

      if (send.recipientId) {
        const recipient = await prisma.listRecipient.findUnique({ where: { id: send.recipientId }, select: { openedAt: true } })
        await prisma.listRecipient.update({
          where: { id: send.recipientId },
          data: { opened: true, openedAt: recipient?.openedAt ?? new Date(), openCount: { increment: 1 } }
        })
      }

      if (isFirstOpen) {
        await prisma.campaign.update({ where: { id: send.campaignId }, data: { openedCount: { increment: 1 } } })
        if (send.runId) {
          await prisma.campaignRun.update({ where: { id: send.runId }, data: { openedCount: { increment: 1 } } })
        }
      }
    } else {
      const isFirstClick = !send.clickedAt
      await prisma.emailSend.update({
        where: { id: send.id },
        data: {
          clickedAt: send.clickedAt ?? new Date(),
          clickCount: { increment: 1 },
          lastClickedUrl: trackedLink.originalUrl
        }
      })

      if (send.recipientId) {
        const recipient = await prisma.listRecipient.findUnique({ where: { id: send.recipientId }, select: { clickedAt: true } })
        await prisma.listRecipient.update({
          where: { id: send.recipientId },
          data: { clicked: true, clickedAt: recipient?.clickedAt ?? new Date(), clickCount: { increment: 1 } }
        })
      }

      if (isFirstClick) {
        await prisma.campaign.update({ where: { id: send.campaignId }, data: { clickedCount: { increment: 1 } } })
        if (send.runId) {
          await prisma.campaignRun.update({ where: { id: send.runId }, data: { clickedCount: { increment: 1 } } })
        }
      }
    }
  } catch {
    // Never let a malformed payload or a transient DB error surface as a
    // 5xx — Sink's webhook delivery is best-effort/non-retried, so failing
    // loudly here would just silently drop the event anyway. Log-and-swallow
    // is strictly better than a stack trace neither side sees again.
  }

  return { ok: true }
})
