import { resolveNs } from 'node:dns/promises'

// Live, no-API-key-needed NS lookup — works for any domain regardless of
// registrar, so the DNS setup section has something useful to show even
// before Namecheap/Cloudflare credentials are configured.
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const domain = await prisma.domain.findUnique({ where: { id } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })

  try {
    const nameservers = await resolveNs(domain.name)
    return { nameservers: nameservers.sort() }
  } catch (err: any) {
    return { nameservers: [], error: err.code || err.message }
  }
})
