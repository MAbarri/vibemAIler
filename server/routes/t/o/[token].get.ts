import { TRANSPARENT_PIXEL_PNG } from '../../../utils/tracking'

// Public, unauthenticated by construction: this lives under server/routes/
// (not server/api/), and the auth middleware only guards paths starting
// with /api/. Recipients' mail clients hit this directly, with no session.
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')

  if (token) {
    try {
      const send = await prisma.emailSend.findUnique({ where: { token } })
      if (send) {
        const isFirstOpen = !send.openedAt
        await prisma.emailSend.update({
          where: { id: send.id },
          data: {
            openedAt: send.openedAt ?? new Date(),
            openCount: { increment: 1 }
          }
        })

        if (send.recipientId) {
          const recipient = await prisma.listRecipient.findUnique({
            where: { id: send.recipientId },
            select: { openedAt: true }
          })
          await prisma.listRecipient.update({
            where: { id: send.recipientId },
            data: {
              opened: true,
              openedAt: recipient?.openedAt ?? new Date(),
              openCount: { increment: 1 }
            }
          })
        }

        if (isFirstOpen) {
          await prisma.campaign.update({ where: { id: send.campaignId }, data: { openedCount: { increment: 1 } } })
          if (send.runId) {
            await prisma.campaignRun.update({ where: { id: send.runId }, data: { openedCount: { increment: 1 } } })
          }
        }
      }
    } catch {
      // Never let a tracking failure break the pixel response to the mail client.
    }
  }

  setResponseHeader(event, 'Content-Type', 'image/png')
  setResponseHeader(event, 'Cache-Control', 'no-store, no-cache, must-revalidate')
  setResponseHeader(event, 'Content-Length', TRANSPARENT_PIXEL_PNG.length)
  return TRANSPARENT_PIXEL_PNG
})
