const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ domain?: string, label?: string }>(event)

  const data: Record<string, unknown> = {}
  if (body.domain !== undefined) {
    const domain = body.domain.trim().toLowerCase()
    if (!domain) throw createError({ statusCode: 400, statusMessage: 'domain is required' })
    if (!DOMAIN_RE.test(domain)) {
      throw createError({ statusCode: 400, statusMessage: 'That doesn\'t look like a valid domain name (no protocol/path, e.g. promo.example.com)' })
    }
    data.domain = domain
  }
  if (body.label !== undefined) {
    data.label = body.label.trim() || null
  }
  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  const linkDomain = await prisma.linkDomain.update({ where: { id }, data }).catch(() => null)
  if (!linkDomain) throw createError({ statusCode: 404, statusMessage: 'Link domain not found' })
  return linkDomain
})
