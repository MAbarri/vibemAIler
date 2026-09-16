import { cloudflareDeleteDnsRecord } from '../../../../utils/cloudflare'
import { getCloudflareCredentials } from '../../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const domainId = Number(getRouterParam(event, 'id'))
  const recordId = Number(getRouterParam(event, 'recordId'))

  const record = await prisma.domainDnsRecord.findUnique({ where: { id: recordId } })
  if (!record || record.domainId !== domainId) throw createError({ statusCode: 404, statusMessage: 'DNS record not found' })

  // Best-effort cleanup on Cloudflare too, if it was ever published there —
  // but don't let a Cloudflare failure block deleting our local copy.
  if (record.cloudflareRecordId) {
    const domain = await prisma.domain.findUnique({ where: { id: domainId } })
    if (domain?.cloudflareZoneId) {
      try {
        const cf = await getCloudflareCredentials()
        await cloudflareDeleteDnsRecord(cf.token, domain.cloudflareZoneId, record.cloudflareRecordId)
      } catch {
        // Ignore — local delete still proceeds below.
      }
    }
  }

  await prisma.domainDnsRecord.delete({ where: { id: recordId } })
  return { ok: true }
})
