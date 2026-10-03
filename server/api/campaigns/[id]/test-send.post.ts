import { randomUUID } from 'node:crypto'
import { applySenderDomain } from '#shared/utils/senderDomain'
import { sendOne, parseHeaders } from '../../../utils/mailer'
import { applyTracking } from '../../../utils/tracking'
import { ensureCampaignTrackedLinks } from '../../../utils/trackedLinks'
import { resolveSenderDomain, type CampaignSettings } from '../../../utils/campaignEngine'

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

  const senderDomain = await resolveSenderDomain(settings as CampaignSettings)
  const baseFrom = settings.fromOverride?.trim() || cred.email
  const fromEmail = senderDomain ? applySenderDomain(baseFrom, senderDomain) : baseFrom
  const fromName = settings.fromName?.trim() || cred.displayName
  const from = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail

  const baseUrl = (useRuntimeConfig().public?.baseUrl || 'http://localhost:3000').replace(/\/$/, '')

  // Test sends go through the exact same tracked-link provisioning + HTML
  // rewrite a real send would, so this is a real way to validate the whole
  // open/click tracking pipeline (including manually-pasted Sink links —
  // see ensureCampaignTrackedLinks) end-to-end without launching a real
  // campaign run against a live list. Skipped entirely when tracking isn't
  // enabled on this campaign, same as a real send.
  let trackedHtml = settings.html
  let testToken: string | undefined
  if (settings.html && (settings.trackOpens || settings.trackClicks)) {
    if (!settings.linkDomainId) {
      throw createError({ statusCode: 400, statusMessage: 'Open/click tracking is enabled but no link domain is configured — pick one on the campaign editor (Sink section) first' })
    }
    const linkDomain = await prisma.linkDomain.findUnique({ where: { id: settings.linkDomainId } })
    if (!linkDomain) {
      throw createError({ statusCode: 400, statusMessage: 'The link domain configured for open/click tracking no longer exists — pick another one on the campaign editor first' })
    }

    const trackedLinks = await ensureCampaignTrackedLinks(id, settings.html, linkDomain.domain, {
      trackOpens: !!settings.trackOpens,
      trackClicks: !!settings.trackClicks
    })

    testToken = randomUUID()
    // No runId/recipientId — this isn't a real ListRecipient/CampaignRun,
    // just a standalone EmailSend row the tracking endpoints can still
    // resolve back to this campaign (and that you can query directly to
    // confirm opens/clicks are being recorded during a test).
    await prisma.emailSend.create({ data: { token: testToken, campaignId: id, email: body.to } })

    trackedHtml = applyTracking(settings.html, testToken, trackedLinks, {
      trackOpens: !!settings.trackOpens,
      trackClicks: !!settings.trackClicks
    })
  }

  const links = {
    unsubscribeUrl: `${baseUrl}/unsubscribe`,
    preferencesUrl: `${baseUrl}/preferences`,
    offerUrl: settings.offerLinkUrl
      ? (testToken ? `${settings.offerLinkUrl}${settings.offerLinkUrl.includes('?') ? '&' : '?'}t=${encodeURIComponent(testToken)}` : settings.offerLinkUrl)
      : undefined
  }

  try {
    const headers = parseHeaders(settings.headersRaw)
    if (mtaVmtaName) headers['X-Virtual-MTA'] = mtaVmtaName
    headers.From = from
    delete headers.from
    delete headers.FROM

    const info = await sendOne({
      smtp,
      credential: { email: cred.email, pass: cred.password },
      from,
      to: body.to,
      name: body.name,
      subject: settings.subject || '(no subject)',
      text: settings.text,
      html: trackedHtml,
      encoding: settings.encoding,
      headers,
      links
    })
    return { ok: true, messageId: info.messageId, usedCredential: cred.email, trackingToken: testToken }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
