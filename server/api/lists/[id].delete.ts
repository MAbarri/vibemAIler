export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  await prisma.list.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'List not found' })
  })
  return { ok: true }
})
