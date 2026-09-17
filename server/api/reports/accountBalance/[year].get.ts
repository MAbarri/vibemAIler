import { getAccountBalance } from '../../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const year = Number(getRouterParam(event, 'year'))
  const creds = await getMaxBountyCredentials()
  try {
    return await getAccountBalance(creds, year)
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
