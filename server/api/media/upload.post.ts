import { ALLOWED_MEDIA_MIME_TYPES, MAX_MEDIA_UPLOAD_BYTES, mediaPublicUrl, saveMediaFile } from '../../utils/media'

export default defineEventHandler(async (event) => {
  const parts = await readMultipartFormData(event)
  if (!parts?.length) {
    throw createError({ statusCode: 400, statusMessage: 'No file uploaded' })
  }

  const filePart = parts.find(p => p.name === 'file' && p.filename)
  if (!filePart) {
    throw createError({ statusCode: 400, statusMessage: 'No file field found in upload' })
  }

  const mimeType = filePart.type || ''
  if (!ALLOWED_MEDIA_MIME_TYPES.includes(mimeType)) {
    throw createError({
      statusCode: 400,
      statusMessage: `Unsupported file type "${mimeType || 'unknown'}" — only images (png, jpg, gif, webp) are supported`
    })
  }

  if (filePart.data.length > MAX_MEDIA_UPLOAD_BYTES) {
    throw createError({
      statusCode: 400,
      statusMessage: `File too large — max ${Math.floor(MAX_MEDIA_UPLOAD_BYTES / (1024 * 1024))}MB`
    })
  }

  const filename = await saveMediaFile(filePart.data, mimeType)

  const media = await prisma.media.create({
    data: {
      filename,
      originalName: filePart.filename || filename,
      mimeType,
      size: filePart.data.length
    }
  })

  return {
    id: media.id,
    filename: media.filename,
    originalName: media.originalName,
    mimeType: media.mimeType,
    size: media.size,
    createdAt: media.createdAt,
    url: mediaPublicUrl(media.filename)
  }
})
