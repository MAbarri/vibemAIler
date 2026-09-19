import { getTrackingLink } from '../../../utils/maxbounty'
import { getMaxBountyCredentials, getSinkApiToken } from '../../../utils/appSettings'
import { createOrUpdateSinkLink } from '../../../utils/sink'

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
  // Reuse the same slug across regenerations (even across a domain switch —
  // Sink links aren't domain-scoped) so the short URL already embedded in
  // this campaign's content, if any, keeps working after a refresh.
  const existingSlug = typeof existingSettings.offerLinkSlug === 'string' ? existingSettings.offerLinkSlug : undefined

  let result
  try {
    result = await createOrUpdateSinkLink(linkDomain.domain, sinkToken, {
      url: trackingLink,
      slug: existingSlug,
      cloaking,
      comment: `vibemailer campaign #${campaign.id}: ${campaign.name}`,
      tags: ['vibemailer']
    })
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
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

  return { offerLinkUrl: result.shortLink }
})
