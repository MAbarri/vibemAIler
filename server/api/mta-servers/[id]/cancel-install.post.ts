export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  cancelMtaServerInstall(id)
  return { ok: true }
})
