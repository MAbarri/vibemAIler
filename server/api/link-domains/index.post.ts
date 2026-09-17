// Same hostname pattern used by the Domains feature (server/api/domains/index.post.ts).
const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i

export default defineEventHandler(async (event) => {
  const body = await readBody<{ domain?: string, label?: string }>(event)
  const domain = (body.domain || '').trim().toLowerCase()
  const label = (body.label || '').trim()

  if (!domain) throw createError({ statusCode: 400, statusMessage: 'domain is required' })
  if (!DOMAIN_RE.test(domain)) {
    throw createError({ statusCode: 400, statusMessage: 'That doesn\'t look like a valid domain name (no protocol/path, e.g. promo.example.com)' })
  }

  const existing = await prisma.linkDomain.findUnique({ where: { domain } })
  if (existing) throw createError({ statusCode: 400, statusMessage: 'That domain has already been added' })

  const linkDomain = await prisma.linkDomain.create({ data: { domain, label: label || null } })
  return linkDomain
})
