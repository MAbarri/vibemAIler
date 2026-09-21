export interface InstallController {
  cancelRequested: boolean
}

// Signals for currently-running MTA server installs in *this* process. The
// DB (MtaServer row: status + installLog) is always the durable source of
// truth for progress; this map only exists so a "cancel" request can
// interrupt an in-flight install loop, and so we can tell a second
// "install" click to no-op instead of starting a duplicate SSH session.
// Mirrors server/utils/activeJobs.ts's role for campaigns.
const activeInstalls = new Map<number, InstallController>()

export function registerInstall(serverId: number): InstallController {
  const controller: InstallController = { cancelRequested: false }
  activeInstalls.set(serverId, controller)
  return controller
}

export function getInstallController(serverId: number): InstallController | undefined {
  return activeInstalls.get(serverId)
}

export function unregisterInstall(serverId: number) {
  activeInstalls.delete(serverId)
}

export function isInstalling(serverId: number): boolean {
  return activeInstalls.has(serverId)
}
