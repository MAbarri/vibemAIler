import { getConversionsReport } from '../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const creds = await getMaxBountyCredentials()
  try {
    return await getConversionsReport(creds, {
      oid: query.oid ? Number(query.oid) : undefined,
      cid: query.cid ? Number(query.cid) : undefined,
      lpid: query.lpid ? Number(query.lpid) : undefined,
      subid: typeof query.subid === 'string' ? query.subid : undefined,
      page: query.page ? Number(query.page) : undefined,
      startDate: typeof query.startDate === 'string' ? query.startDate : undefined,
      endDate: typeof query.endDate === 'string' ? query.endDate : undefined
    })
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
