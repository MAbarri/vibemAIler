import { isSafeRedirectUrl } from '../../../utils/tracking'

// Public, unauthenticated by construction (see server/routes/t/o/[token].get.ts).
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')
  const query = getQuery(event)
  const target = typeof query.u === 'string' ? query.u : ''

  // Fall back somewhere sane rather than 500ing if the link is malformed —
  // this is hit directly by a recipient's browser, a broken response here is
  // a bad, visible experience.
  const fallback = '/'

  if (!target || !isSafeRedirectUrl(target)) {
    return sendRedirect(event, fallback, 302)
  }

  if (token) {
    try {
      const send = await prisma.emailSend.findUnique({ where: { token } })
      if (send) {
        const isFirstClick = !send.clickedAt
        await prisma.emailSend.update({
          where: { id: send.id },
          data: {
            clickedAt: send.clickedAt ?? new Date(),
            clickCount: { increment: 1 },
            lastClickedUrl: target
          }
        })

        if (send.recipientId) {
          const recipient = await prisma.listRecipient.findUnique({
            where: { id: send.recipientId },
            select: { clickedAt: true }
          })
          await prisma.listRecipient.update({
            where: { id: send.recipientId },
            data: {
              clicked: true,
              clickedAt: recipient?.clickedAt ?? new Date(),
              clickCount: { increment: 1 }
            }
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
      // Never let a tracking failure prevent the redirect from happening.
    }
  }

  return sendRedirect(event, target, 302)
})
