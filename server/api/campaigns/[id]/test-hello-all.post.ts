import { sendOne, parseHeaders } from '../../../utils/mailer'
import { generateHelloEmail } from '../../../utils/helloEmail'
import { recordCredentialSuccess } from '../../../utils/credentialHealth'

// Must match server/utils/campaignEngine.ts's MTA_RELAY_PORT.
const MTA_RELAY_PORT = 2525
// Small pacing gap between each credential's test send — avoids the
// validation run itself tripping a provider's own rate-limit/connection-
// slot protections (the very kind of error this whole feature exists to
// deal with elsewhere), and keeps the "queue" framing literal rather than
// firing everything at once.
const DELAY_BETWEEN_SENDS_MS = 400

interface CredentialTestResult {
  credentialId: number
  email: string
  ok: boolean
  error?: string
  banned?: boolean
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Validates every active (non-banned) credential in a campaign's sender
 * list by sending it one real "hello" test email (see generateHelloEmail),
 * sequentially, one at a time. Unlike the live campaign engine's
 * classification (server/utils/mailer.ts's classifySendError +
 * credentialHealth.ts's escalating cooldown), this is a deliberate,
 * explicit health check the operator triggered on purpose — any failure
 * here bans the credential outright (no cooldown/quota nuance), since the
 * whole point is "which of my senders are actually working right now".
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{
    to?: string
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
  if (credentials.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'No active (non-banned) credentials in the selected sender list' })
  }

  const usingMta = settings.sendVia === 'mta'
  const mtaServerIds: number[] = usingMta
    ? (Array.isArray(settings.mtaServerIds) && settings.mtaServerIds.length > 0
        ? settings.mtaServerIds
        : (settings.mtaServerId ? [settings.mtaServerId] : []))
    : []
  const mtaServerId = mtaServerIds[0]
  let mtaServer: { host: string, status: string } | null = null
  if (usingMta) {
    if (!mtaServerId) throw createError({ statusCode: 400, statusMessage: 'No MTA server selected' })
    mtaServer = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
    if (!mtaServer) throw createError({ statusCode: 400, statusMessage: 'Selected MTA server no longer exists' })
    if (mtaServer.status !== 'installed') throw createError({ statusCode: 400, statusMessage: 'Selected MTA server is not installed yet' })
  }

  let proxyUrl: string | undefined
  if (!usingMta) {
    const proxyIds: number[] = settings.proxyIds || []
    if (proxyIds.length > 0) {
      const proxy = await prisma.proxy.findUnique({ where: { id: proxyIds[0] } })
      proxyUrl = proxy?.url
    }
  }

  const headers = parseHeaders(settings.headersRaw)
  const results: CredentialTestResult[] = []

  for (let i = 0; i < credentials.length; i++) {
    const cred = credentials[i]!
    const { subject, text } = generateHelloEmail()
    const fromEmail = settings.fromOverride?.trim() || cred.email
    const fromName = settings.fromName?.trim() || cred.displayName
    const from = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail

    try {
      let smtp: { host: string, port: number, secure: boolean, proxy?: string, noAuth?: boolean }
      const sendHeaders = { ...headers }

      if (usingMta && mtaServer) {
        const vmta = await prisma.mtaVmta.findFirst({ where: { mtaServerId: mtaServerId!, senderCredentialId: cred.id } })
        if (!vmta) {
          throw new Error(`${cred.email} isn't configured as a VMTA on this MTA server yet — use "Sync VMTAs" in the campaign editor first.`)
        }
        smtp = { host: mtaServer.host, port: MTA_RELAY_PORT, secure: false, noAuth: true }
        sendHeaders['X-Virtual-MTA'] = vmta.name
      } else {
        smtp = { host: senderList.smtpHost, port: senderList.smtpPort, secure: senderList.smtpSecure, proxy: proxyUrl }
      }

      await sendOne({
        smtp,
        credential: { email: cred.email, pass: cred.password },
        from,
        to: body.to,
        subject,
        text,
        headers: sendHeaders
      })

      await recordCredentialSuccess(cred.id)
      results.push({ credentialId: cred.id, email: cred.email, ok: true })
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
      results.push({ credentialId: cred.id, email: cred.email, ok: false, error: message, banned: true })
    }

    if (i < credentials.length - 1) await sleep(DELAY_BETWEEN_SENDS_MS)
  }

  const succeeded = results.filter(r => r.ok).length
  return { total: results.length, succeeded, failed: results.length - succeeded, results }
})
