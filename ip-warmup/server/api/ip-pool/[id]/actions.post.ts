import { z } from 'zod'
import { applyManualAction, type ManualAction } from '../../../jobs/ramp-scheduler'

const actionSchema = z.object({
  action: z.enum(['pause', 'resume', 'freeze', 'force_advance', 'rollback_50']),
})

/**
 * Manual override controls for the IP detail page
 * (IP_WARMUP_PLAN.md section 7 / app plan "IP Pool section").
 * POST /api/ip-pool/:id/actions  { "action": "pause" | "resume" | "freeze" | "force_advance" | "rollback_50" }
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid IP id' })
  }

  const body = await readBody(event)
  const parsed = actionSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 422,
      statusMessage: 'Validation failed',
      data: parsed.error.flatten(),
    })
  }

  return applyManualAction(id, parsed.data.action as ManualAction)
})
