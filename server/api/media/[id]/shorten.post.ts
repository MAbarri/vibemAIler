import { getSinkApiToken } from '../../../utils/appSettings'
import { createOrUpdateSinkLink, deleteSinkLink } from '../../../utils/sink'
import { mediaPublicUrl } from '../../../utils/media'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ linkDomainId?: number, cloaking?: boolean }>(event)
  const linkDomainId = Number(body.linkDomainId)
  const cloaking = body.cloaking ?? true
  if (!linkDomainId) throw createError({ statusCode: 400, statusMessage: 'linkDomainId is required' })

  const media = await prisma.media.findUnique({ where: { id } })
  if (!media) throw createError({ statusCode: 404, statusMessage: 'Media not found' })

  const linkDomain = await prisma.linkDomain.findUnique({ where: { id: linkDomainId } })
  if (!linkDomain) throw createError({ statusCode: 404, statusMessage: 'Link domain not found' })

  const sinkToken = await getSinkApiToken()
  const publicUrl = mediaPublicUrl(media.filename)

  // Same "reuse the slug only if it's a true refresh of the exact same
  // domain/cloaking combo" logic as the campaign offer-link flow (see
  // server/api/campaigns/[id]/offer-link.post.ts) — otherwise generate a
  // fresh slug and best-effort clean up the old one.
  const sameDomainCloaking = media.linkDomainId === linkDomainId
  const existingSlug = sameDomainCloaking ? (media.shortSlug ?? undefined) : undefined

  let result
  try {
    result = await createOrUpdateSinkLink(linkDomain.domain, sinkToken, {
      url: publicUrl,
      slug: existingSlug,
      cloaking,
      comment: `vibemailer media #${media.id}: ${media.originalName}`,
      tags: ['vibemailer', 'media']
    })
  } catch (err) {
    throw createError({ statusCode: 400, statusMessage: err instanceof Error ? err.message : 'Failed to generate short link' })
  }

  const previousSlug = media.shortSlug ?? undefined
  if (previousSlug && previousSlug !== result.slug) {
    try {
      await deleteSinkLink(linkDomain.domain, sinkToken, previousSlug)
    } catch {
      // Ignore — the new link was already created/updated successfully above.
    }
  }

  const updated = await prisma.media.update({
    where: { id },
    data: {
      linkDomainId,
      shortSlug: result.slug,
      shortUrl: result.shortLink
    }
  })

  return { shortUrl: updated.shortUrl, shortSlug: updated.shortSlug }
})
