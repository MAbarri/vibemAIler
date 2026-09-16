import { sendOne, parseHeaders } from '../../../utils/mailer'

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

  const settings = { ...(campaign.settings as Record<string, any>), ...(body.settingsOverride || {}) }
  if (!settings.senderListId) throw createError({ statusCode: 400, statusMessage: 'No sender list selected' })

  const senderList = await prisma.senderList.findUnique({ where: { id: settings.senderListId } })
  if (!senderList) throw createError({ statusCode: 400, statusMessage: 'Selected sender list no longer exists' })

  const proxyIds: number[] = settings.proxyIds || []
  let proxyUrl: string | undefined
  if (proxyIds.length > 0) {
    // Rotation doesn't make sense for a single ad-hoc test send — just use the first
    // selected proxy.
    const proxy = await prisma.proxy.findUnique({ where: { id: proxyIds[0] } })
    proxyUrl = proxy?.url
  }
  const smtp = { host: senderList.smtpHost, port: senderList.smtpPort, secure: senderList.smtpSecure, proxy: proxyUrl }

  const credentials = await prisma.senderCredential.findMany({
    where: { senderListId: settings.senderListId, banned: false },
    orderBy: { id: 'asc' }
  })
  if (credentials.length === 0) throw createError({ statusCode: 400, statusMessage: 'No active (non-banned) credentials in the selected sender list' })

  const cred = body.credentialId ? credentials.find(c => c.id === body.credentialId) : credentials[0]
  if (!cred) throw createError({ statusCode: 400, statusMessage: 'Invalid credentialId' })

  const fromEmail = settings.fromOverride?.trim() || cred.email
  const fromName = settings.fromName?.trim() || cred.displayName
  const from = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail

  const baseUrl = (useRuntimeConfig().public?.baseUrl || 'http://localhost:3000').replace(/\/$/, '')
  const links = { unsubscribeUrl: `${baseUrl}/unsubscribe`, preferencesUrl: `${baseUrl}/preferences` }

  try {
    const info = await sendOne({
      smtp,
      credential: { email: cred.email, pass: cred.password },
      from,
      to: body.to,
      subject: settings.subject || '(no subject)',
      text: settings.text,
      html: settings.html,
      encoding: settings.encoding,
      headers: parseHeaders(settings.headersRaw),
      links
    })
    return { ok: true, messageId: info.messageId, usedCredential: cred.email }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
