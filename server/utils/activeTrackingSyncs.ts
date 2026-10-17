// Signals for currently-running "sync openers/clickers" jobs in *this*
// process, keyed by CampaignRun id. The DB (CampaignRun.trackingSyncStatus +
// trackingSyncLog) is always the durable source of truth for progress; this
// map only exists so a second click can no-op instead of starting a
// duplicate job for the same run. Mirrors server/utils/activeInstalls.ts's
// role for MTA server installs.
const activeTrackingSyncs = new Set<number>()

export function registerTrackingSync(runId: number): void {
  activeTrackingSyncs.add(runId)
}

export function unregisterTrackingSync(runId: number): void {
  activeTrackingSyncs.delete(runId)
}

export function isTrackingSyncRunning(runId: number): boolean {
  return activeTrackingSyncs.has(runId)
}
