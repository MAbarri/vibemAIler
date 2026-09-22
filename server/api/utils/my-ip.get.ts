// Server-side outbound IP lookup — used by the Campaign editor to check
// whether *this app's* actual egress IP (not the browser's) is on a given
// MtaServer's trusted-relay list, since that's the IP PMTA will actually
// see when the campaign engine connects to it directly (no SMTP auth in
// this setup — see MtaServer.trustedRelayIps).
export default defineEventHandler(async () => {
  try {
    const res = await $fetch<{ ip: string }>('https://api.ipify.org', { params: { format: 'json' } })
    return { ip: res.ip }
  } catch (err: any) {
    throw createError({ statusCode: 502, statusMessage: `Could not detect this server's public IP: ${err?.message || err}` })
  }
})
