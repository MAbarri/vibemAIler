import { cloudflareCreateWorkerCustomDomain } from '../../../utils/cloudflare'
import { getCloudflareCredentials, getSinkWorkerScriptName } from '../../../utils/appSettings'

// Same hostname pattern used by the Domains/Link Domains "add" endpoints.
const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i
// Subdomain label(s) only — no protocol, no trailing/leading dots. Dots are
// allowed so multi-level subdomains (e.g. "go.promo") work.
const SUBDOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/i

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ subdomain?: string }>(event)
  const subdomain = (body.subdomain || '').trim().toLowerCase()

  if (!subdomain) throw createError({ statusCode: 400, statusMessage: 'subdomain is required' })
  if (!SUBDOMAIN_RE.test(subdomain)) {
    throw createError({ statusCode: 400, statusMessage: 'That doesn\'t look like a valid subdomain (letters, numbers, hyphens and dots only, no protocol)' })
  }

  const domain = await prisma.domain.findUnique({ where: { id } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  if (domain.moveStatus !== 'active' || !domain.cloudflareZoneId) {
    throw createError({ statusCode: 400, statusMessage: 'This domain must be fully moved to Cloudflare (status "active") before it can be linked to the Sink shortener' })
  }

  const hostname = `${subdomain}.${domain.name}`
  if (!DOMAIN_RE.test(hostname)) {
    throw createError({ statusCode: 400, statusMessage: 'That doesn\'t look like a valid hostname' })
  }

  const existingLinkDomain = await prisma.linkDomain.findUnique({ where: { domain: hostname } })
  if (existingLinkDomain) {
    throw createError({ statusCode: 400, statusMessage: `"${hostname}" is already in the Link Domains list` })
  }

  const cf = await getCloudflareCredentials()
  const service = await getSinkWorkerScriptName()

  let workerDomain
  try {
    workerDomain = await cloudflareCreateWorkerCustomDomain(cf.token, cf.accountId, {
      hostname,
      zoneId: domain.cloudflareZoneId,
      service
    })
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: `Cloudflare rejected the Worker Custom Domain binding: ${err.message}` })
  }

  const linkDomain = await prisma.linkDomain.create({
    data: {
      domain: hostname,
      label: domain.name,
      cloudflareWorkerDomainId: workerDomain.id
    }
  })

  return linkDomain
})
