const VALID_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'SRV', 'CAA']

export default defineEventHandler(async (event) => {
  const recordId = Number(getRouterParam(event, 'recordId'))
  const body = await readBody<{
    type?: string
    name?: string
    content?: string
    ttl?: number
    priority?: number
    proxied?: boolean
  }>(event)

  const existing = await prisma.domainDnsRecord.findUnique({ where: { id: recordId } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'DNS record not found' })

  const data: Record<string, unknown> = {}
  if (body.type !== undefined) {
    const type = body.type.trim().toUpperCase()
    if (!VALID_TYPES.includes(type)) {
      throw createError({ statusCode: 400, statusMessage: `type must be one of: ${VALID_TYPES.join(', ')}` })
    }
    data.type = type
  }
  if (body.name !== undefined) {
    const name = body.name.trim()
    if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
    data.name = name
  }
  if (body.content !== undefined) {
    const content = body.content.trim()
    if (!content) throw createError({ statusCode: 400, statusMessage: 'content is required' })
    data.content = content
  }
  if (body.ttl !== undefined) data.ttl = body.ttl > 0 ? Math.floor(body.ttl) : 3600
  if (body.priority !== undefined) data.priority = body.priority
  if (body.proxied !== undefined) data.proxied = !!body.proxied

  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  // Any edit to an already-published record means it no longer matches
  // what's live on Cloudflare — flag it as needing republishing rather than
  // silently going stale (cloudflareRecordId is kept so re-publishing
  // updates the existing Cloudflare record instead of creating a duplicate).
  if (existing.publishStatus === 'published') {
    data.publishStatus = 'draft'
  }

  const record = await prisma.domainDnsRecord.update({ where: { id: recordId }, data })
  return record
})
