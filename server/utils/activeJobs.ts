export interface JobController {
  cancelRequested: boolean
  pauseRequested: boolean
}

// Signals for currently-running campaign loops in *this* process. The DB
// (Campaign row) is always the durable source of truth for progress; this
// map only exists to let pause/cancel interrupt an in-flight async loop.
const activeJobs = new Map<number, JobController>()

export function registerJob(campaignId: number): JobController {
  const controller: JobController = { cancelRequested: false, pauseRequested: false }
  activeJobs.set(campaignId, controller)
  return controller
}

export function getJobController(campaignId: number): JobController | undefined {
  return activeJobs.get(campaignId)
}

export function unregisterJob(campaignId: number) {
  activeJobs.delete(campaignId)
}

export function isRunning(campaignId: number): boolean {
  return activeJobs.has(campaignId)
}
