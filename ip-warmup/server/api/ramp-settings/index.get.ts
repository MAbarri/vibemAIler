import { loadRampConfig } from '../../lib/ramp-settings'

export default defineEventHandler(async () => {
  return loadRampConfig()
})
