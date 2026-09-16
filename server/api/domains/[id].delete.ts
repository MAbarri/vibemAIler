export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  await prisma.domain.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  })
  return { ok: true }
})
