import { z } from 'zod'
import { saveRampAnchors, saveRampSettings } from '../../lib/ramp-settings'

const schema = z.object({
  anchors: z.array(z.object({ day: z.coerce.number().int().min(1), totalVolume: z.coerce.number().int().min(1) })).min(1),
  ceilingVolume: z.coerce.number().int().min(1),
  gmailSplit: z.coerce.number().min(0).max(1),
  outlookSplit: z.coerce.number().min(0).max(1),
  otherSplit: z.coerce.number().min(0).max(1),
})

/** Settings page's "Ramp curve" card - saves both the day->volume anchors and the ISP split/ceiling. */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  try {
    await saveRampAnchors(parsed.data.anchors)
    await saveRampSettings({
      ceilingVolume: parsed.data.ceilingVolume,
      gmailSplit: parsed.data.gmailSplit,
      outlookSplit: parsed.data.outlookSplit,
      otherSplit: parsed.data.otherSplit,
    })
  } catch (err) {
    throw createError({ statusCode: 422, statusMessage: err instanceof Error ? err.message : 'Invalid ramp configuration' })
  }

  return { ok: true }
})
