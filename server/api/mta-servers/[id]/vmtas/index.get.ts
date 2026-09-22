export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const vmtas = await prisma.mtaVmta.findMany({ where: { mtaServerId }, orderBy: { id: 'asc' } })
  return vmtas.map(presentMtaVmta)
})
