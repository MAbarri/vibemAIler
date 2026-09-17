import { listCampaigns, type OfferListName } from '../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../utils/appSettings'

const VALID_LISTS: OfferListName[] = [
  'new',
  'popular',
  'suggested',
  'top',
  'trending',
  'recentlyViewed',
  'recentlyApproved',
  'bookmarked',
  'amPicks'
]

export default defineEventHandler(async (event) => {
  const body = await readBody<{ list?: string, page?: number, limit?: number }>(event)
  const list = body.list as OfferListName
  if (!VALID_LISTS.includes(list)) {
    throw createError({ statusCode: 400, statusMessage: `Invalid list — must be one of: ${VALID_LISTS.join(', ')}` })
  }

  const creds = await getMaxBountyCredentials()

  let campaigns
  try {
    campaigns = await listCampaigns(creds, list, body.page, body.limit)
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }

  const now = new Date()
  for (const c of campaigns) {
    await prisma.affiliateOffer.upsert({
      where: { campaignId: c.campaign_id },
      create: {
        campaignId: c.campaign_id,
        name: c.name,
        status: c.status,
        defaultRate: c.default_rate,
        rateType: c.rate_type,
        thumbnail: c.thumbnail,
        highlight: c.highlight,
        bookmarked: list === 'bookmarked',
        lastSyncedAt: now
      },
      update: {
        name: c.name,
        status: c.status,
        defaultRate: c.default_rate,
        rateType: c.rate_type,
        thumbnail: c.thumbnail,
        highlight: c.highlight,
        // Only ever flip bookmarked to true from this sync (a "bookmarked"
        // list sync). Never flip it false here — an offer can be bookmarked
        // yet still show up when syncing e.g. "top", and that sync has no
        // way of knowing the true current bookmark state.
        ...(list === 'bookmarked' ? { bookmarked: true } : {}),
        lastSyncedAt: now
      }
    })
  }

  return { synced: campaigns.length, list }
})
