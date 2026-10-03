import { applySenderDomain } from '#shared/utils/senderDomain'
import { sendOne, parseHeaders } from '../../../utils/mailer'
import { generateHelloEmail } from '../../../utils/helloEmail'
import { recordCredentialSuccess } from '../../../utils/credentialHealth'
import { resolveSenderDomain, type CampaignSettings } from '../../../utils/campaignEngine'

// Must match server/utils/campaignEngine.ts's MTA_RELAY_PORT.
const MTA_RELAY_PORT = 2525

/**
 * Tests exactly ONE credential — same validation semantics as the old bulk
 * test-hello-all endpoint (any failure bans the credential outright, any
 * success clears its cooldown), but scoped to a single credential per
 * request so the client can drive the queue itself, one at a time, and
 * show live progress as each result comes back rather than waiting for
 * one long request covering the whole sender list.
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{
    to?: string
    credentialId?: number
    settingsOverride?: Record<string, unknown>
  }>(event)

  const campaign = await prisma.campaign.findUnique({ where: { id } })
  if (!campaign) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })
  if (!body.to) throw createError({ statusCode: 400, statusMessage: 'to (test recipient) is required' })
  if (!body.credentialId) throw createError({ statusCode: 400, statusMessage: 'credentialId is required' })

  const settings = { ...(campaign.settings as Record<string, any>), ...(body.settingsOverride || {}) }
  if (!settings.senderListId) throw createError({ statusCode: 400, statusMessage: 'No sender list selected' })

  const senderList = await prisma.senderList.findUnique({ where: { id: settings.senderListId } })
  if (!senderList) throw createError({ statusCode: 400, statusMessage: 'Selected sender list no longer exists' })

  const cred = await prisma.senderCredential.findFirst({
    where: { id: body.credentialId, senderListId: settings.senderListId }
  })
  if (!cred) throw createError({ statusCode: 400, statusMessage: 'Invalid credentialId' })

  const usingMta = settings.sendVia === 'mta'
  const mtaServerIds: number[] = usingMta
    ? (Array.isArray(settings.mtaServerIds) && settings.mtaServerIds.length > 0
        ? settings.mtaServerIds
        : (settings.mtaServerId ? [settings.mtaServerId] : []))
    : []
  const mtaServerId = mtaServerIds[0]

  let proxyUrl: string | undefined
  if (!usingMta) {
    const proxyIds: number[] = settings.proxyIds || []
    if (proxyIds.length > 0) {
      const proxy = await prisma.proxy.findUnique({ where: { id: proxyIds[0] } })
      proxyUrl = proxy?.url
    }
  }

  const { subject, text } = generateHelloEmail()
  const senderDomain = await resolveSenderDomain(settings as CampaignSettings)
  const baseFrom = settings.fromOverride?.trim() || cred.email
  const fromEmail = senderDomain ? applySenderDomain(baseFrom, senderDomain) : baseFrom
  const fromName = settings.fromName?.trim() || cred.displayName
  const from = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail
  const headers = parseHeaders(settings.headersRaw)

  try {
    let smtp: { host: string, port: number, secure: boolean, proxy?: string, noAuth?: boolean }

    if (usingMta) {
      if (!mtaServerId) throw new Error('No MTA server selected')
      const mtaServer = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
      if (!mtaServer) throw new Error('Selected MTA server no longer exists')
      if (mtaServer.status !== 'installed') throw new Error('Selected MTA server is not installed yet')

      const vmta = await prisma.mtaVmta.findFirst({ where: { mtaServerId, senderCredentialId: cred.id } })
      if (!vmta) {
        throw new Error(`${cred.email} isn't configured as a VMTA on this MTA server yet — use "Sync VMTAs" in the campaign editor first.`)
      }
      smtp = { host: mtaServer.host, port: MTA_RELAY_PORT, secure: false, noAuth: true }
      headers['X-Virtual-MTA'] = vmta.name
    } else {
      smtp = { host: senderList.smtpHost, port: senderList.smtpPort, secure: senderList.smtpSecure, proxy: proxyUrl }
    }

    headers.From = from
    delete headers.from
    delete headers.FROM

    await sendOne({
      smtp,
      credential: { email: cred.email, pass: cred.password },
      from,
      to: body.to,
      subject,
      text,
      headers
    })

    await recordCredentialSuccess(cred.id)
    return { ok: true, credentialId: cred.id, email: cred.email }
  } catch (err: any) {
    const message = err?.message || 'send failed'
    await prisma.senderCredential.updateMany({
      where: { id: cred.id, banned: false },
      data: {
        banned: true,
        bannedReason: 'failed "Test hello all senders" validation',
        bannedError: message,
        bannedAt: new Date()
      }
    })
    return { ok: false, credentialId: cred.id, email: cred.email, error: message, banned: true }
  }
})
