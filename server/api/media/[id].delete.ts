import { deleteMediaFile } from '../../utils/media'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const media = await prisma.media.findUnique({ where: { id } })
  if (!media) throw createError({ statusCode: 404, statusMessage: 'Media not found' })

  await deleteMediaFile(media.filename)
  await prisma.media.delete({ where: { id } })

  return { success: true }
})
