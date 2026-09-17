import { getLandingPagesReport } from '../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const creds = await getMaxBountyCredentials()
  try {
    return await getLandingPagesReport(creds, {
      oid: query.oid ? Number(query.oid) : undefined,
      startDate: typeof query.startDate === 'string' ? query.startDate : undefined,
      endDate: typeof query.endDate === 'string' ? query.endDate : undefined
    })
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
