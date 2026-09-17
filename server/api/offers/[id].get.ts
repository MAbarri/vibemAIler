export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const offer = await prisma.affiliateOffer.findUnique({ where: { id } })
  if (!offer) throw createError({ statusCode: 404, statusMessage: 'Offer not found' })
  return offer
})
