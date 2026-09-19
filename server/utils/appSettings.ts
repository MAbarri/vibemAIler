import type { NamecheapCredentials } from './namecheap'
import type { MaxBountyCredentials } from './maxbounty'

export async function getNamecheapCredentials(): Promise<NamecheapCredentials> {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })
  if (!settings?.namecheapApiUser || !settings.namecheapApiKey || !settings.namecheapUsername || !settings.namecheapClientIp) {
    throw createError({ statusCode: 400, statusMessage: 'Namecheap API credentials are not fully configured — set them on the Settings page first' })
  }
  return {
    apiUser: settings.namecheapApiUser,
    apiKey: settings.namecheapApiKey,
    username: settings.namecheapUsername,
    clientIp: settings.namecheapClientIp
  }
}

export async function getCloudflareCredentials(): Promise<{ token: string, accountId: string }> {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })
  if (!settings?.cloudflareApiToken || !settings.cloudflareAccountId) {
    throw createError({ statusCode: 400, statusMessage: 'Cloudflare API credentials are not fully configured — set them on the Settings page first' })
  }
  return { token: settings.cloudflareApiToken, accountId: settings.cloudflareAccountId }
}

export async function getMaxBountyCredentials(): Promise<MaxBountyCredentials> {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })
  if (!settings?.maxbountyEmail || !settings.maxbountyPassword) {
    throw createError({ statusCode: 400, statusMessage: 'MaxBounty API credentials are not fully configured — set them on the Settings page first' })
  }
  return { email: settings.maxbountyEmail, password: settings.maxbountyPassword }
}

export async function getSinkApiToken(): Promise<string> {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })
  if (!settings?.sinkApiToken) {
    throw createError({ statusCode: 400, statusMessage: 'Sink API token is not configured — set it on the Settings page first' })
  }
  return settings.sinkApiToken
}

export async function getSinkWorkerScriptName(): Promise<string> {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })
  if (!settings?.sinkWorkerScriptName) {
    throw createError({ statusCode: 400, statusMessage: 'Sink Worker script name is not configured — set it on the Settings page first' })
  }
  return settings.sinkWorkerScriptName
}
