/**
 * DB-backed overrides for every pause/freeze/rollback trigger in
 * server/lib/decision-engine.ts - same pattern as server/lib/ramp-settings.ts
 * for the ramp curve. Falls back to DEFAULT_DECISION_SETTINGS (the same
 * values that used to be hardcoded constants) when nothing's configured yet.
 */
import { prisma } from './prisma'
import { DEFAULT_DECISION_SETTINGS, type DecisionSettings } from './decision-engine'

export async function loadDecisionSettings(): Promise<DecisionSettings> {
  const row = await prisma.decisionEngineSettings.findUnique({ where: { id: 1 } })
  if (!row) return DEFAULT_DECISION_SETTINGS

  const { id: _id, updatedAt: _updatedAt, ...settings } = row
  return settings
}

export async function saveDecisionSettings(input: DecisionSettings) {
  return prisma.decisionEngineSettings.upsert({
    where: { id: 1 },
    create: { id: 1, ...input },
    update: input,
  })
}
