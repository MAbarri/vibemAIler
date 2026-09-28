export default defineEventHandler(async (event) => {
  const body = await readBody<{
    namecheapApiUser?: string
    namecheapApiKey?: string
    namecheapUsername?: string
    namecheapClientIp?: string
    cloudflareApiToken?: string
    cloudflareAccountId?: string
    maxbountyEmail?: string
    maxbountyPassword?: string
    sinkApiToken?: string
    sinkWorkerScriptName?: string
    sinkWebhookSecret?: string
    pmtaLicense?: string
  }>(event)

  const data = {
    namecheapApiUser: (body.namecheapApiUser ?? '').trim(),
    namecheapApiKey: (body.namecheapApiKey ?? '').trim(),
    namecheapUsername: (body.namecheapUsername ?? '').trim(),
    namecheapClientIp: (body.namecheapClientIp ?? '').trim(),
    cloudflareApiToken: (body.cloudflareApiToken ?? '').trim(),
    cloudflareAccountId: (body.cloudflareAccountId ?? '').trim(),
    maxbountyEmail: (body.maxbountyEmail ?? '').trim(),
    maxbountyPassword: (body.maxbountyPassword ?? '').trim(),
    sinkApiToken: (body.sinkApiToken ?? '').trim(),
    sinkWorkerScriptName: (body.sinkWorkerScriptName ?? '').trim() || 'sink',
    sinkWebhookSecret: (body.sinkWebhookSecret ?? '').trim(),
    pmtaLicense: body.pmtaLicense ?? ''
  }

  await prisma.appSetting.upsert({
    where: { id: 1 },
    create: { id: 1, ...data },
    update: data
  })

  return { ok: true }
})
