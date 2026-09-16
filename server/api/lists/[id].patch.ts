export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ name?: string }>(event)
  const name = (body.name || '').trim()
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })

  const list = await prisma.list.update({ where: { id }, data: { name } }).catch(() => null)
  if (!list) throw createError({ statusCode: 404, statusMessage: 'List not found' })

  return { id: list.id, name: list.name }
})
