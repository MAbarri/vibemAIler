import { testProxyConnectivity } from '../../../utils/proxyTest'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const proxy = await prisma.proxy.findUnique({ where: { id } })
  if (!proxy) throw createError({ statusCode: 404, statusMessage: 'Proxy not found' })

  const result = await testProxyConnectivity(proxy.url)
  return result
})
