import { sendOne, parseHeaders } from '../../../utils/mailer'

// Must match server/utils/campaignEngine.ts's MTA_RELAY_PORT.
const MTA_RELAY_PORT = 2525

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{
    to?: string
    name?: string
    credentialId?: number
    settingsOverride?: Record<string, unknown>
  }>(event)

  const campaign = await prisma.campaign.findUnique({ where: { id } })
  if (!campaign) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })
  if (!body.to) throw createError({ statusCode: 400, statusMessage: 'to (test recipient) is required' })

  const settings = { ...(campaign.settings as Record<string, any>), ...(body.settingsOverride || {}) }
  if (!settings.senderListId) throw createError({ statusCode: 400, statusMessage: 'No sender list selected' })

  const senderList = await prisma.senderList.findUnique({ where: { id: settings.senderListId } })
  if (!senderList) throw createError({ statusCode: 400, statusMessage: 'Selected sender list no longer exists' })

  const credentials = await prisma.senderCredential.findMany({
    where: { senderListId: settings.senderListId, banned: false },
    orderBy: { id: 'asc' }
  })
  if (credentials.length === 0) throw createError({ statusCode: 400, statusMessage: 'No active (non-banned) credentials in the selected sender list' })

  const cred = body.credentialId ? credentials.find(c => c.id === body.credentialId) : credentials[0]
  if (!cred) throw createError({ statusCode: 400, statusMessage: 'Invalid credentialId' })

  // The sender list/credentials are always used for the From-identity below
  // (name/address rotation), regardless of transport — only the actual SMTP
  // connection+auth changes when relaying through an MTA server instead of
  // sending directly to the sender list's own SMTP host.
  let smtp: { host: string, port: number, secure: boolean, proxy?: string, noAuth?: boolean }
  let mtaVmtaName: string | undefined
  if (settings.sendVia === 'mta') {
    // Multiple servers can be selected for rotation during a real run, but
    // an ad-hoc test send just uses the first one — rotation timing doesn't
    // mean anything for a single one-off message.
    const mtaServerIds: number[] = Array.isArray(settings.mtaServerIds) && settings.mtaServerIds.length > 0
      ? settings.mtaServerIds
      : (settings.mtaServerId ? [settings.mtaServerId] : [])
    const mtaServerId = mtaServerIds[0]
    if (!mtaServerId) throw createError({ statusCode: 400, statusMessage: 'No MTA server selected' })
    const mtaServer = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
    if (!mtaServer) throw createError({ statusCode: 400, statusMessage: 'Selected MTA server no longer exists' })
    if (mtaServer.status !== 'installed') throw createError({ statusCode: 400, statusMessage: 'Selected MTA server is not installed yet' })
    smtp = { host: mtaServer.host, port: MTA_RELAY_PORT, secure: false, noAuth: true }

    // Each credential needs its own matching VMTA (one relay identity per
    // mailbox — see resolveCredentials in campaignEngine.ts) rather than a
    // single campaign-wide identity, since PMTA's vmta config is static.
    const vmta = await prisma.mtaVmta.findFirst({ where: { mtaServerId, senderCredentialId: cred.id } })
    if (!vmta) {
      throw createError({
        statusCode: 400,
        statusMessage: `${cred.email} isn't configured as a VMTA on this MTA server yet — use "Sync VMTAs" in the campaign editor first.`
      })
    }
    mtaVmtaName = vmta.name
  } else {
    const proxyIds: number[] = settings.proxyIds || []
    let proxyUrl: string | undefined
    if (proxyIds.length > 0) {
      // Rotation doesn't make sense for a single ad-hoc test send — just use the first
      // selected proxy.
      const proxy = await prisma.proxy.findUnique({ where: { id: proxyIds[0] } })
      proxyUrl = proxy?.url
    }
    smtp = { host: senderList.smtpHost, port: senderList.smtpPort, secure: senderList.smtpSecure, proxy: proxyUrl }
  }

  const fromEmail = settings.fromOverride?.trim() || cred.email
  const fromName = settings.fromName?.trim() || cred.displayName
  const from = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail

  const baseUrl = (useRuntimeConfig().public?.baseUrl || 'http://localhost:3000').replace(/\/$/, '')
  const links = {
    unsubscribeUrl: `${baseUrl}/unsubscribe`,
    preferencesUrl: `${baseUrl}/preferences`,
    offerUrl: settings.offerLinkUrl || undefined
  }

  try {
    const headers = parseHeaders(settings.headersRaw)
    if (mtaVmtaName) headers['X-Virtual-MTA'] = mtaVmtaName

    const info = await sendOne({
      smtp,
      credential: { email: cred.email, pass: cred.password },
      from,
      to: body.to,
      name: body.name,
      subject: settings.subject || '(no subject)',
      text: settings.text,
      html: settings.html,
      encoding: settings.encoding,
      headers,
      links
    })
    return { ok: true, messageId: info.messageId, usedCredential: cred.email }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
