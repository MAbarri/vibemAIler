import { resumeCampaign } from '../../../utils/campaignEngine'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  try {
    await resumeCampaign(id)
    return { ok: true }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
