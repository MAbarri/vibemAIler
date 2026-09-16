const URL_RE = /^(https?|socks4|socks5|socks):\/\/\S+$/i

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: string, url?: string }>(event)
  const name = (body.name || '').trim()
  const url = (body.url || '').trim()
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
  if (!url) throw createError({ statusCode: 400, statusMessage: 'url is required' })
  if (!URL_RE.test(url)) {
    throw createError({ statusCode: 400, statusMessage: 'url must start with http://, https://, socks4://, or socks5://' })
  }

  const proxy = await prisma.proxy.create({ data: { name, url } })
  return proxy
})
