import { planNextDay } from '../../../jobs/ramp-scheduler'

/**
 * Manually triggers the ramp-scheduler for one IP.
 * POST /api/ip-pool/:id/plan-next-day
 *
 * The real trigger is the daily BullMQ repeatable job (server/jobs/scheduler.ts,
 * not yet wired to a live PowerMTA), but this endpoint is useful for the
 * dashboard's manual-override controls (IP_WARMUP_PLAN.md section 7).
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid IP id' })
  }

  return planNextDay(id)
})
