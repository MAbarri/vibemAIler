export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const vmtas = await prisma.mtaVmta.findMany({
    where: { mtaServerId },
    orderBy: { id: 'asc' },
    include: {
      senderCredential: {
        select: { id: true, email: true, banned: true, senderList: { select: { id: true, name: true } } }
      }
    }
  })
  return vmtas.map(presentMtaVmta)
})
