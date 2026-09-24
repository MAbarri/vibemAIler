import { deleteMediaFile } from '../../utils/media'
import { getSinkApiToken } from '../../utils/appSettings'
import { deleteSinkLink } from '../../utils/sink'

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
        // Best-effort — don't block deleting the media over Sink being
        // unreachable.
      }
    }
  }

  await deleteMediaFile(media.filename)
  await prisma.media.delete({ where: { id } })

  return { success: true }
})
