import { cloudflareCreateDnsRecord, cloudflareUpdateDnsRecord } from './cloudflare'

/** Publishes (creates or updates, depending on whether it already has a
 * cloudflareRecordId) a single DomainDnsRecord to Cloudflare, and persists
 * the result (success or error) back onto the row. Shared by the
 * single-record publish endpoint and the publish-all endpoint. */
export async function publishDnsRecord(token: string, zoneId: string, record: {
  id: number
  type: string
  name: string
  content: string
  ttl: number
  priority: number | null
  proxied: boolean
  cloudflareRecordId: string | null
}) {
  const input = {
    type: record.type,
    name: record.name,
    content: record.content,
    ttl: record.ttl,
    ...(record.type === 'MX' ? { priority: record.priority ?? 10 } : {}),
    // Cloudflare rejects `proxied` on record types it doesn't support proxying for.
    ...(['A', 'AAAA', 'CNAME'].includes(record.type) ? { proxied: record.proxied } : {})
  }

  try {
    const result = record.cloudflareRecordId
      ? await cloudflareUpdateDnsRecord(token, zoneId, record.cloudflareRecordId, input)
      : await cloudflareCreateDnsRecord(token, zoneId, input)

    return prisma.domainDnsRecord.update({
      where: { id: record.id },
      data: {
        cloudflareRecordId: result.id,
        publishStatus: 'published',
        publishError: null,
        lastPublishedAt: new Date()
      }
    })
  } catch (err: any) {
    return prisma.domainDnsRecord.update({
      where: { id: record.id },
      data: { publishStatus: 'error', publishError: err.message }
    })
  }
}
