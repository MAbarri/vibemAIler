const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: string, provider?: string, description?: string }>(event)
  const name = (body.name || '').trim().toLowerCase()
  const provider = (body.provider || 'namecheap').trim()
  const description = (body.description || '').trim()

  if (!name) throw createError({ statusCode: 400, statusMessage: 'Domain name is required' })
  if (!DOMAIN_RE.test(name)) throw createError({ statusCode: 400, statusMessage: 'That doesn\'t look like a valid domain name' })

  const existing = await prisma.domain.findUnique({ where: { name } })
  if (existing) throw createError({ statusCode: 400, statusMessage: 'That domain has already been added' })

  const domain = await prisma.domain.create({
    data: { name, provider, description: description || null }
  })

  return { id: domain.id }
})
