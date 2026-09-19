import { cloudflareDeleteWorkerCustomDomain } from '../../utils/cloudflare'
import { getCloudflareCredentials } from '../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))

  const linkDomain = await prisma.linkDomain.findUnique({ where: { id } })
  if (!linkDomain) throw createError({ statusCode: 404, statusMessage: 'Link domain not found' })

  // Best-effort cleanup of the Worker Custom Domain binding, if this row was
  // created via "Link to Sink Shortener" — but don't let a Cloudflare
  // failure block deleting our local copy.
  if (linkDomain.cloudflareWorkerDomainId) {
    try {
      const cf = await getCloudflareCredentials()
      await cloudflareDeleteWorkerCustomDomain(cf.token, cf.accountId, linkDomain.cloudflareWorkerDomainId)
    } catch {
      // Ignore — local delete still proceeds below.
    }
  }

  await prisma.linkDomain.delete({ where: { id } })
  return { ok: true }
})
