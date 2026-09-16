export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ name?: string, settings?: Record<string, unknown> }>(event)

  const existing = await prisma.campaign.findUnique({ where: { id } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })

  if (body.settings && ['running', 'paused'].includes(existing.status)) {
    throw createError({ statusCode: 400, statusMessage: `Cannot edit settings while campaign is ${existing.status}. Pause/cancel it first.` })
  }

  const data: Record<string, unknown> = {}
  if (body.name !== undefined) {
    const name = body.name.trim()
    if (!name) throw createError({ statusCode: 400, statusMessage: 'name cannot be empty' })
    data.name = name
  }
  if (body.settings !== undefined) {
    const mergedSettings = { ...(existing.settings as Record<string, unknown>), ...body.settings }
    data.settings = mergedSettings
    // Keep the relational FK columns (used for joins/display) in sync with the JSON settings.
    data.listId = mergedSettings.listId ? Number(mergedSettings.listId) : null
    data.senderListId = mergedSettings.senderListId ? Number(mergedSettings.senderListId) : null
  }

  const campaign = await prisma.campaign.update({ where: { id }, data })
  return campaign
})
