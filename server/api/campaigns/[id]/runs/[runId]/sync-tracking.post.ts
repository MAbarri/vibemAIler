import { startCampaignRunTrackingSync } from '../../../../../utils/trackingSync'

export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, 'id'))
  const runId = Number(getRouterParam(event, 'runId'))

  try {
    await startCampaignRunTrackingSync(campaignId, runId)
    return { ok: true }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
