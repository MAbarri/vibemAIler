export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  await prisma.proxy.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Proxy not found' })
  })
  return { ok: true }
})
