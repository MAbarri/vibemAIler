export default defineEventHandler(async () => {
  const settings = await prisma.appSetting.findUnique({ where: { id: 1 } })

  return {
    namecheapApiUser: settings?.namecheapApiUser || '',
    namecheapApiKey: settings?.namecheapApiKey || '',
    namecheapUsername: settings?.namecheapUsername || '',
    namecheapClientIp: settings?.namecheapClientIp || '',
    cloudflareApiToken: settings?.cloudflareApiToken || '',
    cloudflareAccountId: settings?.cloudflareAccountId || '',
    maxbountyEmail: settings?.maxbountyEmail || '',
    maxbountyPassword: settings?.maxbountyPassword || '',
    sinkApiToken: settings?.sinkApiToken || '',
    sinkWorkerScriptName: settings?.sinkWorkerScriptName || 'sink',
    sinkWebhookSecret: settings?.sinkWebhookSecret || '',
    pmtaLicense: settings?.pmtaLicense || '',
    dkimSelector: settings?.dkimSelector || '',
    dkimDomain: settings?.dkimDomain || '',
    dkimPrivateKey: settings?.dkimPrivateKey || ''
  }
})
