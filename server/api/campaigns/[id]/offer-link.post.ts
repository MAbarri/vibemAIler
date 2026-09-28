import { getTrackingLink } from '../../../utils/maxbounty'
import { getMaxBountyCredentials, getSinkApiToken } from '../../../utils/appSettings'
import { createOrUpdateSinkLink, deleteSinkLink } from '../../../utils/sink'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ offerId?: number, linkDomainId?: number, cloaking?: boolean }>(event)
  const offerId = Number(body.offerId)
  const linkDomainId = Number(body.linkDomainId)
  const cloaking = body.cloaking ?? true
  if (!offerId) throw createError({ statusCode: 400, statusMessage: 'offerId is required' })
  if (!linkDomainId) throw createError({ statusCode: 400, statusMessage: 'linkDomainId is required' })

  const campaign = await prisma.campaign.findUnique({ where: { id } })
  if (!campaign) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })
  if (['running', 'paused'].includes(campaign.status)) {
    throw createError({ statusCode: 400, statusMessage: `Cannot edit settings while campaign is ${campaign.status}. Pause/cancel it first.` })
  }

  const offer = await prisma.affiliateOffer.findUnique({ where: { id: offerId } })
  if (!offer) throw createError({ statusCode: 404, statusMessage: 'Offer not found' })

  const linkDomain = await prisma.linkDomain.findUnique({ where: { id: linkDomainId } })
  if (!linkDomain) throw createError({ statusCode: 404, statusMessage: 'Link domain not found' })

  const maxbountyCreds = await getMaxBountyCredentials()
  const sinkToken = await getSinkApiToken()

  let trackingLink: string
  try {
    // sub1 identifies which vibemailer campaign this click came from in
    // MaxBounty's own reporting — id-based (not the free-text campaign name)
    // so it's guaranteed to be a safe, unambiguous value.
    trackingLink = await getTrackingLink(maxbountyCreds, offer.campaignId, { sub1: `vm-${campaign.id}` })
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: `MaxBounty: ${err.message}` })
  }

  const existingSettings = campaign.settings as Record<string, unknown>
  // Only reuse the existing slug (in-place update via PUT /api/link/edit) when
  // this is a true "refresh" of the exact same offer/domain/cloaking combo
  // (e.g. re-pulling a fresh MaxBounty tracking link with rotating params) —
  // that's the one case where keeping the same short URL alive matters,
  // since it may already be embedded in previously-sent content. If the
  // offer, link domain, or cloaking setting actually changed, that's a
  // materially different link, so generate a brand new slug instead of
  // silently repointing the old short URL to different content. The old
  // Sink link (if any) is then best-effort deleted so it doesn't linger.
  const sameOfferDomainCloaking = existingSettings.offerId === offerId
    && existingSettings.linkDomainId === linkDomainId
    && existingSettings.offerLinkCloaking === cloaking
  const existingSlug = sameOfferDomainCloaking && typeof existingSettings.offerLinkSlug === 'string'
    ? existingSettings.offerLinkSlug
    : undefined

  let result
  try {
    result = await createOrUpdateSinkLink(linkDomain.domain, sinkToken, {
      url: trackingLink,
      slug: existingSlug,
      cloaking,
      // Note: doesn't need to pass a `redirectWithQuery` flag — this Sink
      // deployment always forwards the query to the destination now (see
      // the fork's server/middleware/1.redirect.ts).
      comment: `vibemailer campaign #${campaign.id}: ${campaign.name}`,
      tags: ['vibemailer']
    })
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }

  // Clean up the previous link if we just replaced it with a new slug —
  // best-effort, don't block on Sink being unreachable.
  const previousSlug = typeof existingSettings.offerLinkSlug === 'string' ? existingSettings.offerLinkSlug : undefined
  if (previousSlug && previousSlug !== result.slug) {
    try {
      await deleteSinkLink(linkDomain.domain, sinkToken, previousSlug)
    } catch {
      // Ignore — the new link was already created/updated successfully above.
    }
  }

  const mergedSettings = {
    ...existingSettings,
    offerId,
    linkDomainId,
    offerLinkSlug: result.slug,
    offerLinkUrl: result.shortLink,
    offerLinkCloaking: cloaking
  }

  await prisma.campaign.update({ where: { id }, data: { settings: mergedSettings } })

  // Register this in CampaignTrackedLink too (sentinel originalUrl, since
  // there's only ever one offer link per campaign) so the Sink webhook
  // receiver (server/routes/webhooks/sink-click.post.ts) can resolve a hit
  // on this slug the same way it resolves any other tracked template link,
  // without a separate lookup path for the offer link.
  await prisma.campaignTrackedLink.upsert({
    where: { campaignId_kind_originalUrl: { campaignId: campaign.id, kind: 'CLICK', originalUrl: 'offer_link' } },
    create: { campaignId: campaign.id, kind: 'CLICK', originalUrl: 'offer_link', sinkSlug: result.slug, sinkDomain: linkDomain.domain },
    update: { sinkSlug: result.slug, sinkDomain: linkDomain.domain }
  })

  return { offerLinkUrl: result.shortLink }
})
