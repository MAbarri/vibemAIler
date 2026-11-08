import { z } from 'zod'
import { saveDecisionSettings } from '../../lib/decision-settings'

const schema = z.object({
  spamtrapEnabled: z.boolean(),
  blacklistEnabled: z.boolean(),
  sndsEnabled: z.boolean(),
  seedSpamWarningEnabled: z.boolean(),
  seedSpamPauseEnabled: z.boolean(),
  complaintRateEnabled: z.boolean(),
  hardBounceRateEnabled: z.boolean(),
  softBounceRateEnabled: z.boolean(),
  gmailSpamRateEnabled: z.boolean(),

  complaintRateWarning: z.coerce.number().min(0).max(1),
  complaintRateCritical: z.coerce.number().min(0).max(1),
  hardBounceRateWarning: z.coerce.number().min(0).max(1),
  hardBounceRateCritical: z.coerce.number().min(0).max(1),
  softBounceRateWarning: z.coerce.number().min(0).max(1),
  gmailSpamRateWarning: z.coerce.number().min(0).max(1),
  gmailSpamRateCritical: z.coerce.number().min(0).max(1),

  seedSpamRepeatedThreshold: z.coerce.number().int().min(1),
  seedSpamCorrectionGraceMinutes: z.coerce.number().int().min(0),
})

/** Settings page's "Pause & Freeze Triggers" card. */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  await saveDecisionSettings(parsed.data)
  return { ok: true }
})
