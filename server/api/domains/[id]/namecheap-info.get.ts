import { namecheapGetDomainInfo } from '../../../utils/namecheap'
import { getNamecheapCredentials } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const domain = await prisma.domain.findUnique({ where: { id } })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  if (domain.provider !== 'namecheap') {
    throw createError({ statusCode: 400, statusMessage: 'This domain\'s provider is not Namecheap' })
  }

  const creds = await getNamecheapCredentials()
  try {
    const info = await namecheapGetDomainInfo(creds, domain.name)
    return info
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
