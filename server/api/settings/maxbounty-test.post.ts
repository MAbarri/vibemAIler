import { getAffiliateInfo } from '../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../utils/appSettings'

export default defineEventHandler(async () => {
  const creds = await getMaxBountyCredentials()

  try {
    const info = await getAffiliateInfo(creds)
    const name = info.affiliate_personal_information?.name
    return {
      ok: true,
      message: name ? `Connected as ${name} (publisher #${info.publisher_id})` : `Connected (publisher #${info.publisher_id})`
    }
  } catch (err: any) {
    return { ok: false, message: err.message || 'Connection failed' }
  }
})
