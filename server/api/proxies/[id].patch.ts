const URL_RE = /^(https?|socks4|socks5|socks):\/\/\S+$/i

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ name?: string, url?: string }>(event)

  const data: Record<string, unknown> = {}
  if (body.name !== undefined) {
    const name = body.name.trim()
    if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
    data.name = name
  }
  if (body.url !== undefined) {
    const url = body.url.trim()
    if (!url) throw createError({ statusCode: 400, statusMessage: 'url is required' })
    if (!URL_RE.test(url)) {
      throw createError({ statusCode: 400, statusMessage: 'url must start with http://, https://, socks4://, or socks5://' })
    }
    data.url = url
  }
  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  const proxy = await prisma.proxy.update({ where: { id }, data }).catch(() => null)
  if (!proxy) throw createError({ statusCode: 404, statusMessage: 'Proxy not found' })
  return proxy
})
