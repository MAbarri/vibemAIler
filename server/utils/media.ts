import { randomUUID } from 'node:crypto'
import { mkdir, unlink, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Local disk, no mounted volume — files here do NOT survive a
// redeploy/container recreation (see the Media model's comment in
// schema.prisma). Kept outside of .output so a rebuild doesn't touch it,
// but a fresh container/deploy still starts from an empty directory.
const MEDIA_DIR = join(process.cwd(), 'media-uploads')

// Images only, per the current scope of the Media feature. svg is
// deliberately excluded — it can carry embedded scripts/JS, which is a real
// XSS risk when served back same-origin.
export const ALLOWED_MEDIA_MIME_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const MAX_MEDIA_UPLOAD_BYTES = 10 * 1024 * 1024 // 10MB

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp'
}

let dirReady: Promise<void> | undefined
function ensureMediaDir() {
  dirReady ??= mkdir(MEDIA_DIR, { recursive: true }).then(() => undefined)
  return dirReady
}

export function mediaFilePath(filename: string) {
  return join(MEDIA_DIR, filename)
}

export function mediaExtensionForMimeType(mimeType: string) {
  return EXT_BY_MIME[mimeType] ?? ''
}

export function mediaPublicUrl(filename: string) {
  const config = useRuntimeConfig()
  const base = config.public.baseUrl.replace(/\/+$/, '')
  return `${base}/media/${filename}`
}

export async function saveMediaFile(buffer: Buffer, mimeType: string) {
  await ensureMediaDir()
  const filename = `${randomUUID()}${mediaExtensionForMimeType(mimeType)}`
  const path = mediaFilePath(filename)
  await writeFile(path, buffer)
  return filename
}

export async function readMediaFile(filename: string) {
  return readFile(mediaFilePath(filename))
}

export async function deleteMediaFile(filename: string) {
  try {
    await unlink(mediaFilePath(filename))
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err
  }
}
