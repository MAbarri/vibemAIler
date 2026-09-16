const VALID_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'SRV', 'CAA']

export default defineEventHandler(async (event) => {
  const domainId = Number(getRouterParam(event, 'id'))
  const domain = await prisma.domain.findUnique({ where: { id: domainId } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })

  const body = await readBody<{
    type?: string
    name?: string
    content?: string
    ttl?: number
    priority?: number
    proxied?: boolean
  }>(event)

  const type = (body.type || '').trim().toUpperCase()
  const name = (body.name || '').trim()
  const content = (body.content || '').trim()

  if (!VALID_TYPES.includes(type)) {
    throw createError({ statusCode: 400, statusMessage: `type must be one of: ${VALID_TYPES.join(', ')}` })
  }
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required (use "@" for the root domain)' })
  if (!content) throw createError({ statusCode: 400, statusMessage: 'content is required' })

  const record = await prisma.domainDnsRecord.create({
    data: {
      domainId,
      type,
      name,
      content,
      ttl: body.ttl && body.ttl > 0 ? Math.floor(body.ttl) : 3600,
      priority: type === 'MX' ? (body.priority ?? 10) : null,
      proxied: !!body.proxied
    }
  })

  return record
})
