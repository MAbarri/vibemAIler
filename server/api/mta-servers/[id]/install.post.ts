export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  try {
    await startMtaServerInstall(id)
    return { ok: true }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
