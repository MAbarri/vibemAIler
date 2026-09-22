import dns from 'node:dns'

const resolvePtr = (ip: string) => new Promise<string[]>((resolve, reject) => {
  dns.reverse(ip, (err, hostnames) => err ? reject(err) : resolve(hostnames))
})

// Live reverse-DNS (PTR) check for a direct VMTA's source IP — read-only,
// can't fix PTR itself (that's set at the VPS host's control panel, not
// something this app's DNS/Domains automation can reach), just tells you
// whether it's set up and matches the configured HELO domain yet.
export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const vmtaId = Number(getRouterParam(event, 'vmtaId'))
  const vmta = await prisma.mtaVmta.findFirst({ where: { id: vmtaId, mtaServerId } })
  if (!vmta) throw createError({ statusCode: 404, statusMessage: 'VMTA not found' })
  if (vmta.type !== 'direct' || !vmta.sourceIp) {
    throw createError({ statusCode: 400, statusMessage: 'PTR check only applies to a direct VMTA with a source IP set' })
  }

  try {
    const hostnames = await resolvePtr(vmta.sourceIp)
    const matches = vmta.heloDomain ? hostnames.some(h => h.replace(/\.$/, '').toLowerCase() === vmta.heloDomain!.replace(/\.$/, '').toLowerCase()) : false
    return { ok: true, hostnames, matches }
  } catch {
    return { ok: true, hostnames: [], matches: false }
  }
})
