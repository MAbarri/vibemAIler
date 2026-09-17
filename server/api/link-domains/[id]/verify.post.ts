import { verifySinkToken } from '../../../utils/sink'
import { getSinkApiToken } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const domain = await prisma.linkDomain.findUnique({ where: { id } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Link domain not found' })

  const token = await getSinkApiToken()
  try {
    const result = await verifySinkToken(domain.domain, token)
    return { ok: true, message: `Connected to "${result.name}" via ${domain.domain}` }
  } catch (err: any) {
    return { ok: false, message: err.message || 'Verification failed' }
  }
})
