import { getReferralsReport } from '../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../utils/appSettings'

export default defineEventHandler(async () => {
  const creds = await getMaxBountyCredentials()
  try {
    return await getReferralsReport(creds)
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
