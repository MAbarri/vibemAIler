import { listExpiredCampaigns } from '../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../utils/appSettings'

export default defineEventHandler(async () => {
  const creds = await getMaxBountyCredentials()
  try {
    const expired = await listExpiredCampaigns(creds)
    return expired
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
