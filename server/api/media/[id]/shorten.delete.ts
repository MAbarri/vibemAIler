import { getSinkApiToken } from '../../../utils/appSettings'
import { deleteSinkLink } from '../../../utils/sink'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const media = await prisma.media.findUnique({ where: { id } })
  if (!media) throw createError({ statusCode: 404, statusMessage: 'Media not found' })

  if (media.shortSlug && media.linkDomainId) {
    const linkDomain = await prisma.linkDomain.findUnique({ where: { id: media.linkDomainId } })
    if (linkDomain) {
      try {
        const sinkToken = await getSinkApiToken()
        await deleteSinkLink(linkDomain.domain, sinkToken, media.shortSlug)
      } catch {
        // Best-effort — still clear the local record below even if Sink is
        // unreachable, so the app doesn't get stuck showing a dead link.
      }
    }
  }

  await prisma.media.update({
    where: { id },
    data: { shortUrl: null, shortSlug: null, linkDomainId: null }
  })

  return { success: true }
})
