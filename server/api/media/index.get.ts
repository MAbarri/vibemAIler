import { mediaPublicUrl } from '../../utils/media'

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const q = typeof query.q === 'string' ? query.q.trim() : ''

  const media = await prisma.media.findMany({
    where: q
      ? { originalName: { contains: q, mode: 'insensitive' } }
      : undefined,
    orderBy: { createdAt: 'desc' }
  })

  return media.map(m => ({
    id: m.id,
    filename: m.filename,
    originalName: m.originalName,
    mimeType: m.mimeType,
    size: m.size,
    createdAt: m.createdAt,
    url: mediaPublicUrl(m.filename),
    shortUrl: m.shortUrl,
    linkDomainId: m.linkDomainId
  }))
})
