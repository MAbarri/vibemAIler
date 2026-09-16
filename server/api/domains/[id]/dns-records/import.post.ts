import { cloudflareListDnsRecords } from '../../../../utils/cloudflare'
import { getCloudflareCredentials } from '../../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const domainId = Number(getRouterParam(event, 'id'))

  const domain = await prisma.domain.findUnique({ where: { id: domainId } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  if (!domain.cloudflareZoneId) {
    throw createError({ statusCode: 400, statusMessage: 'Move this domain to Cloudflare first — there\'s no zone to import records from yet' })
  }

  const cf = await getCloudflareCredentials()
  const cfRecords = await cloudflareListDnsRecords(cf.token, domain.cloudflareZoneId)

  const existing = await prisma.domainDnsRecord.findMany({
    where: { domainId, cloudflareRecordId: { not: null } }
  })
  const existingByCloudflareId = new Map(existing.map(r => [r.cloudflareRecordId, r]))

  let imported = 0
  let updated = 0
  const now = new Date()

  for (const cfRecord of cfRecords) {
    const local = existingByCloudflareId.get(cfRecord.id)
    const data = {
      type: cfRecord.type,
      name: cfRecord.name,
      content: cfRecord.content,
      ttl: cfRecord.ttl || 3600,
      priority: cfRecord.priority ?? null,
      proxied: !!cfRecord.proxied,
      publishStatus: 'published',
      publishError: null,
      lastPublishedAt: now
    }

    if (local) {
      await prisma.domainDnsRecord.update({ where: { id: local.id }, data })
      updated++
    } else {
      await prisma.domainDnsRecord.create({ data: { domainId, cloudflareRecordId: cfRecord.id, ...data } })
      imported++
    }
  }

  return { imported, updated, total: cfRecords.length }
})
