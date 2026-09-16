import { publishDnsRecord } from '../../../../utils/dnsPublish'
import { getCloudflareCredentials } from '../../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const domainId = Number(getRouterParam(event, 'id'))

  const domain = await prisma.domain.findUnique({ where: { id: domainId } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  if (!domain.cloudflareZoneId) {
    throw createError({ statusCode: 400, statusMessage: 'Move this domain to Cloudflare first — there\'s no zone to publish records into yet' })
  }

  const records = await prisma.domainDnsRecord.findMany({
    where: { domainId, publishStatus: { in: ['draft', 'error'] } }
  })

  const cf = await getCloudflareCredentials()
  const results = []
  for (const record of records) {
    results.push(await publishDnsRecord(cf.token, domain.cloudflareZoneId, record))
  }

  const failed = results.filter(r => r.publishStatus === 'error').length
  return { published: results.length - failed, failed, records: results }
})
