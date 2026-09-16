export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ provider?: string, description?: string }>(event)

  const data: Record<string, unknown> = {}
  if (body.provider !== undefined) {
    const provider = body.provider.trim()
    if (!provider) throw createError({ statusCode: 400, statusMessage: 'provider is required' })
    data.provider = provider
  }
  if (body.description !== undefined) {
    data.description = body.description.trim() || null
  }
  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  const domain = await prisma.domain.update({ where: { id }, data }).catch(() => null)
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  return domain
})
