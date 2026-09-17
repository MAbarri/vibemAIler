import { deleteSinkLink } from '../../utils/sink'
import { getSinkApiToken } from '../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const existing = await prisma.campaign.findUnique({ where: { id } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })

  if (['running', 'paused'].includes(existing.status)) {
    throw createError({ statusCode: 400, statusMessage: `Cannot delete a campaign that is ${existing.status}. Cancel it first.` })
  }

  // Best-effort cleanup of the Sink short link this campaign generated, if
  // any — never let Sink being unreachable/misconfigured block the delete.
  const settings = existing.settings as Record<string, unknown>
  const offerLinkSlug = typeof settings.offerLinkSlug === 'string' ? settings.offerLinkSlug : undefined
  const linkDomainId = settings.linkDomainId ? Number(settings.linkDomainId) : undefined
  if (offerLinkSlug && linkDomainId) {
    try {
      const linkDomain = await prisma.linkDomain.findUnique({ where: { id: linkDomainId } })
      const sinkToken = await getSinkApiToken().catch(() => undefined)
      if (linkDomain && sinkToken) {
        await deleteSinkLink(linkDomain.domain, sinkToken, offerLinkSlug)
      }
    } catch {
      // Swallow — deleting the vibemailer campaign should never be blocked
      // by Sink being unreachable.
    }
  }

  await prisma.campaign.delete({ where: { id } })
  return { ok: true }
})
