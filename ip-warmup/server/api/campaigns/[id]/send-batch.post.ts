import { dispatchCampaignBatch } from '../../../jobs/campaign-dispatch'

/**
 * Simulated send: no PowerMTA exists yet, so this exercises the real
 * audience/quota/suppression pipeline and writes real send_events, without
 * actually transmitting email. See server/jobs/campaign-dispatch.ts.
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid campaign id' })
  }
  return dispatchCampaignBatch(id)
})
