import { publishDnsRecord } from '../../../../../utils/dnsPublish'
import { getCloudflareCredentials } from '../../../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const domainId = Number(getRouterParam(event, 'id'))
  const recordId = Number(getRouterParam(event, 'recordId'))

  const domain = await prisma.domain.findUnique({ where: { id: domainId } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  if (!domain.cloudflareZoneId) {
    throw createError({ statusCode: 400, statusMessage: 'Move this domain to Cloudflare first — there\'s no zone to publish records into yet' })
  }

  const record = await prisma.domainDnsRecord.findUnique({ where: { id: recordId } })
  if (!record || record.domainId !== domainId) throw createError({ statusCode: 404, statusMessage: 'DNS record not found' })

  const cf = await getCloudflareCredentials()
  const updated = await publishDnsRecord(cf.token, domain.cloudflareZoneId, record)
  return updated
})
