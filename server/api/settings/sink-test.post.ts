import { verifySinkToken } from '../../utils/sink'

export default defineEventHandler(async () => {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })
  if (!settings?.sinkApiToken) {
    return { ok: false, message: 'No Sink API token saved yet' }
  }

  const domain = await prisma.linkDomain.findFirst({ orderBy: { createdAt: 'asc' } })
  if (!domain) {
    return { ok: false, message: 'Add at least one domain on the Link Domains page first, then test again' }
  }

  try {
    const result = await verifySinkToken(domain.domain, settings.sinkApiToken)
    return { ok: true, message: `Connected to "${result.name}" via ${domain.domain}` }
  } catch (err: any) {
    return { ok: false, message: err.message || 'Connection failed' }
  }
})
