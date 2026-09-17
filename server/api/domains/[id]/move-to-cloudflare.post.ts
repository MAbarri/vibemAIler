import { cloudflareCreateZone, cloudflareFindZoneByName } from '../../../utils/cloudflare'
import { namecheapSetCustomNameservers } from '../../../utils/namecheap'
import { getCloudflareCredentials, getNamecheapCredentials } from '../../../utils/appSettings'
import { publishDnsRecord } from '../../../utils/dnsPublish'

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

    // Persist the zone as soon as we have it, before attempting anything
    // else — if a record publish fails below, re-clicking "Move to
    // Cloudflare" again should reuse this zone rather than re-create it.
    await prisma.domain.update({
      where: { id },
      data: { cloudflareZoneId: zone.id, cloudflareNameservers: zone.name_servers }
    })

    // Publish every not-yet-live record (drafted manually, or via "Scan
    // DNS") to the new zone BEFORE switching nameservers — otherwise the
    // zone is empty at the exact moment DNS authority moves to Cloudflare,
    // which would take the domain's site/email/etc. down until records are
    // added. If any of them fail to publish, stop here and do NOT switch
    // nameservers — better to keep the domain safely on its current,
    // working DNS until every record is confirmed live on the new zone.
    const pendingRecords = await prisma.domainDnsRecord.findMany({
      where: { domainId: id, publishStatus: { in: ['draft', 'error'] } }
    })
    const publishResults = []
    for (const record of pendingRecords) {
      publishResults.push(await publishDnsRecord(cf.token, zone.id, record))
    }
    const failed = publishResults.filter(r => r.publishStatus === 'error')
    if (failed.length > 0) {
      const message = `${failed.length} of ${pendingRecords.length} DNS record(s) failed to publish to the new Cloudflare zone — nameservers were NOT switched. Fix the failing record(s) below and click "Move to Cloudflare" again.`
      await prisma.domain.update({ where: { id }, data: { moveStatus: 'error', moveError: message } })
      throw new Error(message)
    }

    const nsUpdated = await namecheapSetCustomNameservers(nc, domain.name, zone.name_servers)
    if (!nsUpdated) {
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
    return { ...saved, publishedRecords: publishResults.length }
  } catch (err: any) {
    await prisma.domain.update({ where: { id }, data: { moveStatus: 'error', moveError: err.message } })
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
