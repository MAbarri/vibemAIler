import { resolveNs } from 'node:dns/promises'
import { cloudflareGetZone } from '../../../utils/cloudflare'
import { getCloudflareCredentials } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const domain = await prisma.domain.findUnique({ where: { id } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  if (!domain.cloudflareZoneId) {
    throw createError({ statusCode: 400, statusMessage: 'This domain hasn\'t been moved to Cloudflare yet' })
  }

  const cf = await getCloudflareCredentials()

  let detectedNameservers: string[] = []
  try {
    detectedNameservers = await resolveNs(domain.name)
  } catch {
    // Non-fatal — the Cloudflare zone status below is the authoritative signal.
  }

  try {
    const zone = await cloudflareGetZone(cf.token, domain.cloudflareZoneId)
    const saved = await prisma.domain.update({
      where: { id },
      data: {
        moveStatus: zone.status === 'active' ? 'active' : 'pending',
        moveError: null,
        lastCheckedAt: new Date()
      }
    })
    return { ...saved, detectedNameservers }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
