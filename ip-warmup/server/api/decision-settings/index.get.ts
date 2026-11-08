import { loadDecisionSettings } from '../../lib/decision-settings'

export default defineEventHandler(async () => {
  return loadDecisionSettings()
})
