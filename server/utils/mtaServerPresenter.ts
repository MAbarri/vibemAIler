// Never expose sshPassword to the client — it's write-only from the API's
// perspective (set on create/update, decrypted server-side only inside
// mtaServerInstall.ts to actually SSH in).
export function presentMtaServer<T extends { sshPassword?: unknown }>(server: T) {
  const { sshPassword, ...rest } = server
  return rest
}
