// Never expose sshPassword to the client — it's write-only from the API's
// perspective (set on create/update, decrypted server-side only inside
// mtaServerInstall.ts to actually SSH in).
export function presentMtaServer<T extends { sshPassword?: unknown }>(server: T) {
  const { sshPassword, ...rest } = server
  return rest
}

// Same idea for a relay VMTA's upstream SMTP password.
export function presentMtaVmta<T extends { relayPassword?: unknown }>(vmta: T) {
  const { relayPassword, ...rest } = vmta
  return { ...rest, hasRelayPassword: !!relayPassword }
}
