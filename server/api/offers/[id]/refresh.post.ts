import { getCampaignDetails } from '../../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const offer = await prisma.affiliateOffer.findUnique({ where: { id } })
  if (!offer) throw createError({ statusCode: 404, statusMessage: 'Offer not found' })

  const creds = await getMaxBountyCredentials()

  let details
  try {
    details = await getCampaignDetails(creds, offer.campaignId)
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }

  const updated = await prisma.affiliateOffer.update({
    where: { id },
    data: {
      name: details.details.name,
      status: details.details.status,
      thumbnail: details.details.thumbnail,
      description: details.details.description,
      keywords: details.details.keywords,
      trackingType: details.details.tracking_type,
      epc: details.details.epc,
      geoFiltering: details.details.geo_filtering === 'Y',
      osFiltering: details.details.os_filtering === 'Y',
      desktopTraffic: details.details.desktop_traffic === 'Y',
      mobileTraffic: details.details.mobile_traffic === 'Y',
      affiliateCampaignStatus: details.details.affiliate_campaign_status,
      landingPageSample: details.details.landing_page_sample,
      dailyCap: details.details.daily_cap,
      expiryDate: details.details.expiry_date,
      allowedCountries: details.allowed_countries || [],
      allowedTrafficTypes: details.allowed_traffic_types || {},
      commission: details.commission || {},
      dayparting: details.dayparting ?? undefined,
      lastDetailFetchAt: new Date()
    }
  })

  return updated
})
