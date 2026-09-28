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

/** Used to verify the `webhook-signature` header on incoming Sink
 * `link.clicked` webhook deliveries — returns null (rather than throwing)
 * when unset, since the webhook receiver needs to respond distinctly to
 * "not configured" vs. "bad signature". */
export async function getSinkWebhookSecret(): Promise<string | null> {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })
  return settings?.sinkWebhookSecret || null
}
