import { readMediaFile } from '../../utils/media'

// Public, unauthenticated by construction: this lives under server/routes/
// (not server/api/), and the auth middleware only guards paths starting
// with /api/ — mirrors server/routes/t/o|c/[token].get.ts. Recipients'
// mail clients (and anyone with the link) hit this directly, no session.
export default defineEventHandler(async (event) => {
  const filename = getRouterParam(event, 'filename')
  if (!filename) throw createError({ statusCode: 404, statusMessage: 'Not found' })

  const media = await prisma.media.findUnique({ where: { filename } })
  if (!media) throw createError({ statusCode: 404, statusMessage: 'Not found' })

  let buffer: Buffer
  try {
    buffer = await readMediaFile(filename)
  } catch {
    throw createError({ statusCode: 404, statusMessage: 'File missing on disk' })
  }

  setHeader(event, 'Content-Type', media.mimeType)
  setHeader(event, 'Cache-Control', 'public, max-age=31536000, immutable')
  return buffer
})
