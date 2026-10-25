/**
 * DB-backed overrides for the ramp curve (server/lib/ramp-schedule.ts is
 * kept pure/sync and fully unit-testable - this is the thin async layer
 * that lets Settings make the day->volume curve and ISP split
 * user-configurable, falling back to IP_WARMUP_PLAN.md's defaults when
 * nothing's been configured yet).
 */
import { prisma } from './prisma'
import {
  DEFAULT_RAMP_ANCHORS,
  STEADY_STATE_CEILING,
  DEFAULT_ISP_SPLIT,
  type RampAnchor,
  type IspGroup,
} from './ramp-schedule'

export interface ResolvedRampConfig {
  anchors: RampAnchor[]
  ceiling: number
  ispSplit: Record<IspGroup, number>
}

export async function loadRampConfig(): Promise<ResolvedRampConfig> {
  const [anchorRows, settings] = await Promise.all([
    prisma.rampAnchor.findMany({ orderBy: { day: 'asc' } }),
    prisma.rampSettings.findUnique({ where: { id: 1 } }),
  ])

  const anchors: RampAnchor[] =
    anchorRows.length > 0
      ? anchorRows.map((a) => ({ day: a.day, totalVolume: a.totalVolume }))
      : DEFAULT_RAMP_ANCHORS

  const ceiling = settings?.ceilingVolume ?? STEADY_STATE_CEILING

  const ispSplit: Record<IspGroup, number> = settings
    ? { gmail: settings.gmailSplit, outlook: settings.outlookSplit, other: settings.otherSplit }
    : DEFAULT_ISP_SPLIT

  return { anchors, ceiling, ispSplit }
}

/** Replaces the entire ramp anchor curve wholesale (Settings page save action). */
export async function saveRampAnchors(anchors: { day: number; totalVolume: number }[]) {
  const sorted = [...anchors].sort((a, b) => a.day - b.day)
  if (sorted.length === 0) throw new Error('At least one anchor is required')
  if (sorted[0].day !== 1) throw new Error('The first anchor must be day 1 (the starting volume)')

  await prisma.$transaction([prisma.rampAnchor.deleteMany({}), prisma.rampAnchor.createMany({ data: sorted })])
}

export interface RampSettingsInput {
  ceilingVolume: number
  gmailSplit: number
  outlookSplit: number
  otherSplit: number
}

export async function saveRampSettings(input: RampSettingsInput) {
  const sum = input.gmailSplit + input.outlookSplit + input.otherSplit
  if (Math.abs(sum - 1) > 0.01) {
    throw new Error(`ISP split must add up to 1.0 (currently ${sum.toFixed(2)})`)
  }
  return prisma.rampSettings.upsert({ where: { id: 1 }, create: { id: 1, ...input }, update: input })
}
