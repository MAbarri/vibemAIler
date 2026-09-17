export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  await prisma.linkDomain.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Link domain not found' })
  })
  return { ok: true }
})
