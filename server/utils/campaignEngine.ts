import { randomUUID } from 'node:crypto'
import { sendOne, parseHeaders, isCredentialBanError } from './mailer'
import { registerJob, getJobController, unregisterJob } from './activeJobs'
import { applyTracking } from './tracking'

export type RecipientFilter = 'all' | 'excludeUnsubscribed' | 'openersOnly' | 'clickersOnly'

// PMTA's bundled smtp-listener (see server/assets/pmta/configs/parameters/pmta_smtp_listener.conf)
// — this app connects here unauthenticated, relying on its own IP being on
// the target MtaServer's trustedRelayIps list (see mtaServerInstall.ts)
// rather than SMTP AUTH.
const MTA_RELAY_PORT = 2525

export interface CampaignSettings {
  listId: number | null
  senderListId: number | null
  proxyIds?: number[]
  proxyRotateEvery?: number
  fromName?: string
  fromOverride?: string
  subject?: string
  headersRaw?: string
  text?: string
  html?: string
  encoding?: string
  perCredential: number
  batchSize: number
  delayMs: number
  maxEmails?: number
  skipEmails?: number
  monitorEmail?: string
  monitorEvery?: number
  trackOpens?: boolean
  trackClicks?: boolean
  recipientFilter?: RecipientFilter
  offerId?: number | null
  linkDomainId?: number | null
  offerLinkSlug?: string
  offerLinkUrl?: string
  // 'mta' relays through an installed MtaServer (PowerMTA) instead of
  // connecting directly to the sender list's own SMTP host — the sender
  // list/credentials are still used for From-identity rotation/pacing (see
  // resolveCredentials), only the actual SMTP connection+auth changes.
  // Each credential must have a matching MtaVmta on that server (one VMTA
  // per credential — see server/api/mta-servers/[id]/vmtas/sync-sender-list.post.ts)
  // before a campaign can send this way; resolveCredentials looks these up
  // and tags each one with its vmtaName.
  sendVia?: 'smtp' | 'mta'
  mtaServerId?: number | null
}

interface EngineCredential {
  id: number
  email: string
  pass: string
  displayName: string
  // Set when sendVia === 'mta' — the name of this credential's matching
  // MtaVmta, tagged onto each message it sends as an X-Virtual-MTA header
  // so PMTA routes it through the right relay identity (see runOneBatch).
  vmtaName?: string
}

interface EngineProxy {
  id: number
  url: string
}

/** A recipient as tracked through the send pipeline — carries `name` (for
 * the {{recipient_name}} merge tag) and `id` (so buildTrackedHtml doesn't
 * need to re-look-up the ListRecipient row by email) alongside the email
 * address itself. */
export interface EngineRecipient {
  id?: number
  email: string
  name?: string
}

/** Campaigns paused before `retryQueue`/`recipients` carried anything beyond
 * a bare email string persist that old shape in the DB (Campaign.retryQueue
 * is a JSON column) — normalize either shape back into EngineRecipient[] so
 * a Resume on an old paused campaign doesn't crash. */
function normalizeRecipients(raw: unknown): EngineRecipient[] {
  if (!Array.isArray(raw)) return []
  return raw.map((r): EngineRecipient => {
    if (typeof r === 'string') return { email: r }
    if (r && typeof r === 'object' && 'email' in r && typeof (r as { email: unknown }).email === 'string') {
      return r as EngineRecipient
    }
    return { email: '' }
  }).filter(r => r.email)
}

interface EngineState {
  recipients: EngineRecipient[]
  credentials: EngineCredential[]
  smtp: { host: string, port: number, secure: boolean, noAuth?: boolean }
  proxies: EngineProxy[]
  credentialQuota: Record<string, number>
  rrPointer: number
  queueIndex: number
  retryQueue: EngineRecipient[]
  sentCount: number
  failedCount: number
  skippedCount: number
  /** The CampaignRun row this run's progress should be checkpointed against.
   * Set by startCampaign() (new run) or resumeCampaign() (continues the
   * still-open run created by the last start()). Undefined only if no run
   * row could be found (e.g. legacy data from before this existed). */
  runId?: number
}

/** Picks the currently-active proxy for the `sentSoFar`-th send (0-indexed), based on
 * total successful sends so far. With 0 proxies selected, returns undefined (direct
 * connection). With 1 proxy, always returns it. With 2+, rotates to the next proxy
 * in the list every `rotateEvery` successful sends — derived purely from `sentCount`
 * (which is already checkpointed to the DB), so rotation position survives pause/resume
 * with no extra persisted state. */
function pickProxyUrl(proxies: EngineProxy[], sentSoFar: number, rotateEvery?: number): string | undefined {
  if (proxies.length === 0) return undefined
  if (proxies.length === 1 || !rotateEvery || rotateEvery <= 0) return proxies[0]!.url
  const idx = Math.floor(sentSoFar / rotateEvery) % proxies.length
  return proxies[idx]!.url
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function buildFrom(cred: EngineCredential, settings: CampaignSettings): string {
  const fromEmail = settings.fromOverride?.trim() || cred.email
  const fromName = settings.fromName?.trim() || cred.displayName
  return fromName ? `"${fromName}" <${fromEmail}>` : fromEmail
}

async function resolveRecipients(settings: CampaignSettings): Promise<EngineRecipient[]> {
  if (!settings.listId) throw new Error('No list selected for this campaign')

  const filter = settings.recipientFilter || 'excludeUnsubscribed'
  const where: Record<string, unknown> = { listId: settings.listId }
  // 'all' is the one explicit escape hatch that includes unsubscribed
  // recipients too — every other mode always excludes them, even when
  // targeting openers/clickers, so a targeted re-send can never accidentally
  // re-email someone who opted out.
  if (filter !== 'all') where.unsubscribed = false
  if (filter === 'openersOnly') where.opened = true
  if (filter === 'clickersOnly') where.clicked = true

  const total = await prisma.listRecipient.count({ where })
  if (total === 0) throw new Error('No recipients match the selected list and recipient filter')

  const skip = settings.skipEmails && settings.skipEmails > 0 ? settings.skipEmails : 0
  if (skip >= total) {
    throw new Error(`skipEmails (${skip}) skips past all matching recipients (${total}) — nothing left to send`)
  }
  const take = settings.maxEmails && settings.maxEmails > 0 ? settings.maxEmails : undefined

  const rows = await prisma.listRecipient.findMany({
    where,
    orderBy: { id: 'asc' },
    skip,
    take,
    select: { id: true, email: true, name: true }
  })
  return rows.map(r => ({ id: r.id, email: r.email, name: r.name || undefined }))
}

async function resolveCredentials(settings: CampaignSettings): Promise<EngineCredential[]> {
  if (!settings.senderListId) throw new Error('No sender list selected for this campaign')
  const rows = await prisma.senderCredential.findMany({
    where: { senderListId: settings.senderListId, banned: false },
    orderBy: { id: 'asc' }
  })
  if (rows.length === 0) {
    throw new Error('No active (non-banned) credentials in the selected sender list')
  }

  if (settings.sendVia !== 'mta') {
    return rows.map(r => ({ id: r.id, email: r.email, pass: r.password, displayName: r.displayName }))
  }

  // Each credential needs its own matching VMTA on the selected MTA server
  // (see server/api/mta-servers/[id]/vmtas/sync-sender-list.post.ts) — one
  // relay identity per mailbox, since PMTA's own vmta config is static and
  // can't rotate credentials the way this loop otherwise would. Bail out
  // clearly (rather than silently sending some without the right header)
  // if the sync hasn't been run/kept up to date.
  if (!settings.mtaServerId) throw new Error('No MTA server selected for this campaign')
  const vmtas = await prisma.mtaVmta.findMany({
    where: { mtaServerId: settings.mtaServerId, senderCredentialId: { in: rows.map(r => r.id) } },
    select: { senderCredentialId: true, name: true }
  })
  const vmtaNameByCredentialId = new Map(vmtas.map(v => [v.senderCredentialId!, v.name]))

  const missing = rows.filter(r => !vmtaNameByCredentialId.has(r.id))
  if (missing.length > 0) {
    throw new Error(
      `${missing.length} of ${rows.length} sender credential(s) aren't configured as VMTAs yet on the selected MTA server `
      + '— use "Sync VMTAs" in the campaign editor first.'
    )
  }

  return rows.map(r => ({ id: r.id, email: r.email, pass: r.password, displayName: r.displayName, vmtaName: vmtaNameByCredentialId.get(r.id) }))
}

async function resolveSmtp(settings: CampaignSettings): Promise<{ host: string, port: number, secure: boolean, noAuth?: boolean }> {
  if (settings.sendVia === 'mta') {
    if (!settings.mtaServerId) throw new Error('No MTA server selected for this campaign')
    const mtaServer = await prisma.mtaServer.findUnique({ where: { id: settings.mtaServerId } })
    if (!mtaServer) throw new Error('Selected MTA server no longer exists')
    if (mtaServer.status !== 'installed') throw new Error('Selected MTA server is not installed (PMTA isn\'t running on it yet)')
    // No SMTP AUTH — PMTA trusts this app's IP instead (MtaServer.trustedRelayIps).
    return { host: mtaServer.host, port: MTA_RELAY_PORT, secure: false, noAuth: true }
  }
  if (!settings.senderListId) throw new Error('No sender list selected for this campaign')
  const senderList = await prisma.senderList.findUnique({ where: { id: settings.senderListId } })
  if (!senderList) throw new Error('Selected sender list no longer exists')
  return { host: senderList.smtpHost, port: senderList.smtpPort, secure: senderList.smtpSecure }
}

async function resolveProxies(settings: CampaignSettings): Promise<EngineProxy[]> {
  // Proxies rotate the *outbound connection's* source IP for direct-SMTP
  // sends — meaningless once mail is instead relayed through an MTA
  // server's own VPS IP, so they're ignored (and disabled in the editor UI)
  // in that mode.
  if (settings.sendVia === 'mta') return []
  const ids = settings.proxyIds || []
  if (ids.length === 0) return []
  const rows = await prisma.proxy.findMany({ where: { id: { in: ids } } })
  const byId = new Map(rows.map(r => [r.id, r]))
  // Preserve the operator's chosen order (and silently skip any proxy ids that were
  // since deleted) rather than whatever order the DB happens to return.
  return ids.filter(id => byId.has(id)).map(id => ({ id, url: byId.get(id)!.url }))
}

async function addLog(campaignId: number, entry: {
  level: string
  toEmail?: string
  credentialEmail?: string
  messageId?: string
  error?: string
  note?: string
}) {
  await prisma.campaignLog.create({ data: { campaignId, ...entry } })
}

/**
 * Builds this recipient's tracked copy of the HTML body (if open/click
 * tracking is enabled for the campaign and there is an HTML body at all —
 * plain-text-only emails can't carry invisible tracking). Creates the
 * EmailSend row that the public tracking endpoints look the token up
 * against. Returns the original html untouched when tracking isn't enabled.
 */
async function buildTrackedHtml(
  campaignId: number,
  runId: number | undefined,
  settings: CampaignSettings,
  recipient: EngineRecipient,
  baseUrl: string
): Promise<string | undefined> {
  if (!settings.html || (!settings.trackOpens && !settings.trackClicks)) return settings.html

  // Prefer the id already resolved in resolveRecipients() to avoid a
  // redundant lookup by email for every single send; only falls back to a
  // fresh query for recipients that don't carry one (e.g. the monitor-email
  // copy, which isn't a real ListRecipient row).
  let recipientId: number | undefined = recipient.id
  if (recipientId === undefined && settings.listId) {
    const found = await prisma.listRecipient.findFirst({
      where: { listId: settings.listId, email: recipient.email },
      select: { id: true }
    })
    recipientId = found?.id
  }

  const token = randomUUID()
  await prisma.emailSend.create({ data: { token, campaignId, runId, recipientId, email: recipient.email } })

  return applyTracking(settings.html, token, baseUrl, {
    trackOpens: !!settings.trackOpens,
    trackClicks: !!settings.trackClicks
  })
}

async function persistProgress(campaignId: number, state: EngineState, status?: string, errorMessage?: string) {
  await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      queueIndex: state.queueIndex,
      rrPointer: state.rrPointer,
      credentialQuota: state.credentialQuota,
      retryQueue: state.retryQueue as any, // eslint-disable-line @typescript-eslint/no-explicit-any -- Prisma's Json column type doesn't infer array-of-objects cleanly
      sentCount: state.sentCount,
      failedCount: state.failedCount,
      skippedCount: state.skippedCount,
      ...(status ? { status } : {}),
      ...(errorMessage !== undefined ? { errorMessage } : {})
    }
  })

  if (state.runId) {
    // Any status other than 'paused' that reaches here is terminal (done/cancelled).
    const terminal = !!status && status !== 'paused'
    await prisma.campaignRun.update({
      where: { id: state.runId },
      data: {
        sentCount: state.sentCount,
        failedCount: state.failedCount,
        skippedCount: state.skippedCount,
        ...(status ? { status } : {}),
        ...(errorMessage !== undefined ? { errorMessage } : {}),
        ...(terminal ? { endedAt: new Date() } : {})
      }
    })
  }
}

/**
 * Processes one "wave" of up to `batchSize` recipients, distributed
 * round-robin across credentials with remaining quota. If batchSize exceeds
 * the number of active credentials, a credential can get more than one
 * recipient in the same wave — those are sent sequentially against that one
 * connection, while different credentials still run concurrently with each
 * other.
 *
 * Returns the number of recipients assigned in this wave (0 = stuck: no
 * credential has quota left).
 */
async function runOneBatch(campaignId: number, settings: CampaignSettings, state: EngineState): Promise<number> {
  const credCount = state.credentials.length
  const baseUrl = (useRuntimeConfig().public?.baseUrl || 'http://localhost:3000').replace(/\/$/, '')
  const links = {
    unsubscribeUrl: `${baseUrl}/unsubscribe`,
    preferencesUrl: `${baseUrl}/preferences`,
    // Same shortened offer link for every recipient in this run — generated
    // once, up front, in the campaign editor (see offer-link.post.ts), not
    // per-recipient.
    offerUrl: settings.offerLinkUrl || undefined
  }

  const assignments: { to: EngineRecipient, credIndex: number }[] = []
  const nextRecipient = (): EngineRecipient | undefined => {
    if (state.retryQueue.length > 0) return state.retryQueue.shift()
    if (state.queueIndex < state.recipients.length) return state.recipients[state.queueIndex++]
    return undefined
  }
  const hasMoreToAssign = () => state.retryQueue.length > 0 || state.queueIndex < state.recipients.length

  while (assignments.length < settings.batchSize && hasMoreToAssign()) {
    let found = -1
    for (let i = 0; i < credCount; i++) {
      const idx = (state.rrPointer + i) % credCount
      const cred = state.credentials[idx]!
      if ((state.credentialQuota[cred.id] ?? 0) > 0) {
        found = idx
        break
      }
    }
    if (found === -1) break // every credential is out of quota

    const cred = state.credentials[found]!
    state.rrPointer = (found + 1) % credCount
    state.credentialQuota[cred.id] = (state.credentialQuota[cred.id] ?? 0) - 1
    const to = nextRecipient()
    if (to === undefined) break
    assignments.push({ to, credIndex: found })
  }

  if (assignments.length === 0) return 0

  const groups = new Map<number, EngineRecipient[]>()
  for (const a of assignments) {
    if (!groups.has(a.credIndex)) groups.set(a.credIndex, [])
    groups.get(a.credIndex)!.push(a.to)
  }

  const groupPromises = [...groups.entries()].map(async ([credIndex, tos]) => {
    const cred = state.credentials[credIndex]!
    const from = buildFrom(cred, settings)
    const headers = parseHeaders(settings.headersRaw)
    // Tag the message so PMTA routes it through this credential's own
    // direct/relay identity instead of whatever its default vmta would be.
    if (cred.vmtaName) headers['X-Virtual-MTA'] = cred.vmtaName

    for (let i = 0; i < tos.length; i++) {
      const to = tos[i]!
      // Proxy assignment is based on total successful sends so far (across the whole
      // campaign, not per-credential) — picked fresh for each send so rotation can
      // happen mid-wave, and derived from state.sentCount so it's resumable for free.
      const proxyUrl = pickProxyUrl(state.proxies, state.sentCount, settings.proxyRotateEvery)
      const smtp = { ...state.smtp, proxy: proxyUrl }
      try {
        const trackedHtml = await buildTrackedHtml(campaignId, state.runId, settings, to, baseUrl)
        const info = await sendOne({
          smtp,
          credential: cred,
          from,
          to: to.email,
          name: to.name,
          subject: settings.subject,
          text: settings.text,
          html: trackedHtml,
          encoding: settings.encoding,
          headers,
          links
        })
        state.sentCount++
        // Capture the checkpoint count immediately after incrementing, before any
        // `await` (including the log write below) — addLog() is a real async DB
        // write here (unlike the old in-memory version), so it yields to the event
        // loop, and concurrent credential groups could otherwise both observe the
        // same post-increment value if we read it after awaiting.
        const checkpointCount = state.sentCount
        await addLog(campaignId, { level: 'ok', toEmail: to.email, credentialEmail: cred.email, messageId: info.messageId })

        if (settings.monitorEmail && settings.monitorEvery && settings.monitorEvery > 0 && checkpointCount % settings.monitorEvery === 0) {
          try {
            const monitorInfo = await sendOne({
              smtp,
              credential: cred,
              from,
              to: settings.monitorEmail,
              subject: `[Monitor #${checkpointCount}] ${settings.subject || ''}`,
              text: settings.text,
              html: settings.html,
              encoding: settings.encoding,
              headers,
              links
            })
            await addLog(campaignId, {
              level: 'monitor',
              toEmail: settings.monitorEmail,
              credentialEmail: cred.email,
              messageId: monitorInfo.messageId,
              note: `checkpoint after ${checkpointCount} sent`
            })
          } catch (err: any) {
            await addLog(campaignId, {
              level: 'monitor-error',
              toEmail: settings.monitorEmail,
              credentialEmail: cred.email,
              error: err.message,
              note: `checkpoint after ${checkpointCount} sent`
            })
          }
        }
      } catch (err: any) {
        state.failedCount++
        await addLog(campaignId, { level: 'error', toEmail: to.email, credentialEmail: cred.email, error: err.message })

        if (isCredentialBanError(err)) {
          state.credentialQuota[cred.id] = 0
          await prisma.senderCredential.updateMany({
            where: { id: cred.id, banned: false },
            data: { banned: true, bannedReason: 'auto-detected send failure', bannedError: err.message, bannedAt: new Date() }
          })
          await addLog(campaignId, {
            level: 'banned',
            credentialEmail: cred.email,
            error: err.message,
            note: 'credential banned — excluded from the rest of this run and future runs'
          })

          const abandoned = tos.slice(i + 1)
          if (abandoned.length) state.retryQueue.push(...abandoned)
          break // stop sending more on this now-dead credential
        }
      }
    }
  })

  await Promise.allSettled(groupPromises)
  return assignments.length
}

async function finalize(campaignId: number, state: EngineState, status: 'done' | 'cancelled') {
  const remaining = state.recipients.slice(state.queueIndex).concat(state.retryQueue)
  state.skippedCount = remaining.length
  await persistProgress(campaignId, state, status)
}

async function runLoop(campaignId: number, settings: CampaignSettings, state: EngineState) {
  const controller = getJobController(campaignId)

  try {
    while (state.queueIndex < state.recipients.length || state.retryQueue.length > 0) {
      if (controller?.cancelRequested) {
        await finalize(campaignId, state, 'cancelled')
        return
      }
      if (controller?.pauseRequested) {
        await persistProgress(campaignId, state, 'paused')
        return
      }

      const processed = await runOneBatch(campaignId, settings, state)
      const remainingAfter = state.recipients.length - state.queueIndex + state.retryQueue.length
      const totalProcessedSoFar = state.recipients.length - remainingAfter
      const batchNumber = Math.ceil(totalProcessedSoFar / settings.batchSize) || 1
      const totalBatches = Math.ceil(state.recipients.length / settings.batchSize)
      if (processed === 0) {
        await finalize(campaignId, state, 'done')
        return
      }

      // Persist progress after every batch (crash-safe checkpointing).
      await persistProgress(campaignId, state)

      if (controller?.cancelRequested) {
        await finalize(campaignId, state, 'cancelled')
        return
      }
      if (controller?.pauseRequested) {
        await persistProgress(campaignId, state, 'paused')
        return
      }

      const more = state.queueIndex < state.recipients.length || state.retryQueue.length > 0
      await addLog(campaignId, {
        level: 'batch',
        note: `Batch ${batchNumber}/${totalBatches} complete — ${processed} processed (${totalProcessedSoFar}/${state.recipients.length} total)${
          state.retryQueue.length > 0 ? `, ${state.retryQueue.length} awaiting retry on another credential` : ''
        }${more && settings.delayMs > 0 ? ` — pausing ${settings.delayMs}ms` : ''}`
      })

      if (more && settings.delayMs > 0) await sleep(settings.delayMs)
    }

    await finalize(campaignId, state, 'done')
  } catch (err: any) {
    await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'error', errorMessage: err.message } })
    if (state.runId) {
      await prisma.campaignRun.update({
        where: { id: state.runId },
        data: {
          status: 'error',
          errorMessage: err.message,
          endedAt: new Date(),
          sentCount: state.sentCount,
          failedCount: state.failedCount,
          skippedCount: state.skippedCount
        }
      })
    }
  } finally {
    unregisterJob(campaignId)
  }
}

async function resolveMtaServerName(settings: CampaignSettings): Promise<string | null> {
  if (settings.sendVia !== 'mta' || !settings.mtaServerId) return null
  const mtaServer = await prisma.mtaServer.findUnique({ where: { id: settings.mtaServerId }, select: { name: true } })
  return mtaServer?.name ?? null
}

export async function startCampaign(campaignId: number) {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: { list: { select: { name: true } }, senderList: { select: { name: true } } }
  })
  if (!campaign) throw new Error('Campaign not found')
  if (['running', 'paused'].includes(campaign.status)) {
    throw new Error(`Campaign is already ${campaign.status}`)
  }

  const settings = campaign.settings as unknown as CampaignSettings
  const recipients = await resolveRecipients(settings)
  const credentials = await resolveCredentials(settings)
  const smtp = await resolveSmtp(settings)
  const proxies = await resolveProxies(settings)
  const mtaServerName = await resolveMtaServerName(settings)

  const run = await prisma.campaignRun.create({
    data: {
      campaignId,
      status: 'running',
      skipEmails: settings.skipEmails ?? 0,
      maxEmails: settings.maxEmails ?? 0,
      listId: settings.listId ?? null,
      listName: campaign.list?.name ?? null,
      senderListId: settings.senderListId ?? null,
      senderListName: campaign.senderList?.name ?? null,
      mtaServerId: settings.sendVia === 'mta' ? (settings.mtaServerId ?? null) : null,
      mtaServerName,
      total: recipients.length
    }
  })

  const state: EngineState = {
    recipients,
    credentials,
    smtp,
    proxies,
    credentialQuota: Object.fromEntries(credentials.map(c => [c.id, settings.perCredential])),
    rrPointer: 0,
    queueIndex: 0,
    retryQueue: [],
    sentCount: 0,
    failedCount: 0,
    skippedCount: 0,
    runId: run.id
  }

  await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      status: 'running',
      total: recipients.length,
      queueIndex: 0,
      rrPointer: 0,
      credentialQuota: state.credentialQuota,
      retryQueue: [],
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      openedCount: 0,
      clickedCount: 0,
      errorMessage: null
    }
  })
  await prisma.campaignLog.deleteMany({ where: { campaignId } })

  registerJob(campaignId)
  void runLoop(campaignId, settings, state)
}

export async function resumeCampaign(campaignId: number) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new Error('Campaign not found')
  if (campaign.status !== 'paused') throw new Error(`Cannot resume a campaign with status "${campaign.status}"`)

  const settings = campaign.settings as unknown as CampaignSettings
  const recipients = await resolveRecipients(settings)
  const credentials = await resolveCredentials(settings)
  const smtp = await resolveSmtp(settings)
  const proxies = await resolveProxies(settings)

  const prevQuota = (campaign.credentialQuota as Record<string, number>) || {}
  const credentialQuota: Record<string, number> = {}
  for (const c of credentials) {
    credentialQuota[c.id] = prevQuota[c.id] ?? settings.perCredential
  }

  // Resume continues the run created by the last start() — find the still-open
  // one (no endedAt yet) rather than creating a new CampaignRun row.
  const activeRun = await prisma.campaignRun.findFirst({
    where: { campaignId, endedAt: null },
    orderBy: { id: 'desc' }
  })

  const state: EngineState = {
    recipients,
    credentials,
    smtp,
    proxies,
    credentialQuota,
    rrPointer: campaign.rrPointer,
    queueIndex: Math.min(campaign.queueIndex, recipients.length),
    retryQueue: normalizeRecipients(campaign.retryQueue),
    sentCount: campaign.sentCount,
    failedCount: campaign.failedCount,
    skippedCount: campaign.skippedCount,
    runId: activeRun?.id
  }

  await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'running', total: recipients.length, errorMessage: null } })
  if (activeRun) {
    await prisma.campaignRun.update({ where: { id: activeRun.id }, data: { status: 'running', total: recipients.length } })
  }
  await addLog(campaignId, { level: 'batch', note: `Resuming campaign from ${state.queueIndex}/${recipients.length}` })

  registerJob(campaignId)
  void runLoop(campaignId, settings, state)
}

export async function pauseCampaign(campaignId: number) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new Error('Campaign not found')
  if (campaign.status !== 'running') throw new Error(`Cannot pause a campaign with status "${campaign.status}"`)

  const controller = getJobController(campaignId)
  if (!controller) throw new Error('Campaign is not actively running in this server process (it may need a fresh Resume after a server restart)')
  controller.pauseRequested = true
}

export async function cancelCampaign(campaignId: number) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new Error('Campaign not found')

  const controller = getJobController(campaignId)
  if (controller) {
    controller.cancelRequested = true
    return
  }

  // No live loop (e.g. it was paused, or the server restarted) — safe to mark directly.
  if (['running', 'paused'].includes(campaign.status)) {
    await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'cancelled' } })
    const activeRun = await prisma.campaignRun.findFirst({
      where: { campaignId, endedAt: null },
      orderBy: { id: 'desc' }
    })
    if (activeRun) {
      await prisma.campaignRun.update({
        where: { id: activeRun.id },
        data: {
          status: 'cancelled',
          endedAt: new Date(),
          sentCount: campaign.sentCount,
          failedCount: campaign.failedCount,
          skippedCount: campaign.skippedCount
        }
      })
    }
  }
}
