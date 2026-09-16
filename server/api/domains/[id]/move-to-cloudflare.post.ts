import { cloudflareCreateZone, cloudflareFindZoneByName } from '../../../utils/cloudflare'
import { namecheapSetCustomNameservers } from '../../../utils/namecheap'
import { getCloudflareCredentials, getNamecheapCredentials } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const domain = await prisma.domain.findUnique({ where: { id } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  if (domain.provider !== 'namecheap') {
    throw createError({ statusCode: 400, statusMessage: 'Automated nameserver migration is only supported for Namecheap domains right now' })
  }

  const cf = await getCloudflareCredentials()
  const nc = await getNamecheapCredentials()

  try {
    // Create the zone on Cloudflare (or reuse it if it's already there —
    // Cloudflare errors on creating a duplicate zone).
    let zone
    try {
      zone = await cloudflareCreateZone(cf.token, cf.accountId, domain.name)
    } catch {
      zone = await cloudflareFindZoneByName(cf.token, domain.name)
      if (!zone) throw new Error('Could not create or find a matching zone on Cloudflare')
    }

    const updated = await namecheapSetCustomNameservers(nc, domain.name, zone.name_servers)
    if (!updated) {
      throw new Error('Namecheap did not confirm the nameserver update')
    }

    const saved = await prisma.domain.update({
      where: { id },
      data: {
        cloudflareZoneId: zone.id,
        cloudflareNameservers: zone.name_servers,
        moveStatus: zone.status === 'active' ? 'active' : 'pending',
        moveError: null,
        lastCheckedAt: new Date()
      }
    })
    return saved
  } catch (err: any) {
    await prisma.domain.update({ where: { id }, data: { moveStatus: 'error', moveError: err.message } })
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
