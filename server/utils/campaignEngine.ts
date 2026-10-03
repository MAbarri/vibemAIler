import { randomUUID } from 'node:crypto'
import { applySenderDomain } from '#shared/utils/senderDomain'
import { sendOne, parseHeaders, classifySendError } from './mailer'
import { recordCredentialFailure, recordCredentialSuccess, isCoolingDown } from './credentialHealth'
import { registerJob, getJobController, unregisterJob } from './activeJobs'
import { applyTracking, type TrackedLinkMaps as CampaignTrackedLinkMaps } from './tracking'
import { ensureCampaignTrackedLinks } from './trackedLinks'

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
  senderDomainId?: number | null
  rewriteSenderDomain?: boolean
  offerLinkSlug?: string
  offerLinkUrl?: string
  // 'mta' relays through one or more installed MtaServers (PowerMTA) instead
  // of connecting directly to the sender list's own SMTP host — the sender
  // list/credentials are still used for From-identity rotation/pacing (see
  // resolveCredentials), only the actual SMTP connection+auth changes. Each
  // credential must have a matching MtaVmta on *every* selected server (one
  // VMTA per credential per server — see
  // server/api/mta-servers/[id]/vmtas/sync-sender-list.post.ts) before a
  // campaign can send this way; resolveCredentials looks these up and tags
  // each credential with its per-server vmtaName.
  sendVia?: 'smtp' | 'mta'
  // Deprecated — superseded by mtaServerIds below, kept only so campaigns
  // saved before multi-server support shipped keep working unchanged (see
  // normalizeMtaServerIds()). Never written by the current editor UI.
  mtaServerId?: number | null
  // Multiple servers rotate the same way proxies do (see pickProxyUrl) —
  // every mtaServerRotateEvery successful sends, move to the next server in
  // this list, independent of which credential happens to be sending.
  mtaServerIds?: number[]
  mtaServerRotateEvery?: number
}

interface EngineCredential {
  id: number
  email: string
  pass: string
  displayName: string
  // Loaded fresh at start()/resume() and checked live against Date.now() in
  // the round-robin picker (see runOneBatch) — not just filtered out once
  // up front — so a credential automatically becomes eligible again the
  // instant its cooldown window passes, even mid-run. Distinct from
  // `banned` (which resolveCredentials already excludes from `rows`
  // entirely — a banned credential never even makes it into this list).
  cooldownUntil?: Date | null
  // Set when sendVia === 'mta' — this credential's matching MtaVmta name on
  // each selected server (keyed by MtaServer.id), tagged onto each message
  // as an X-Virtual-MTA header so PMTA routes it through the right relay
  // identity (see runOneBatch). A credential can have a different VMTA per
  // server, since MtaVmta rows are unique per (mtaServerId, senderCredentialId).
  vmtaNameByServer?: Record<number, string>
}

interface EngineProxy {
  id: number
  url: string
}

interface EngineMtaServer {
  id: number
  host: string
}

/** A recipient as tracked through the send pipeline — carries `name` (for
 * the {{recipient_name}} merge tag) and `id` (so buildTrackedHtml doesn't
 * need to re-look-up the ListRecipient row by email) alongside the email
 * address itself. */
export interface EngineRecipient {
  id?: number
  email: string
  name?: string
  // Total send attempts made so far, across every credential this
  // recipient has been (re)assigned to after a requeue-worthy failure
  // (ban/quota/connection/transient — never for 'recipient-rejected',
  // which isn't requeued at all). Capped at MAX_SEND_ATTEMPTS in
  // runOneBatch — once exhausted, the recipient is logged as a final
  // failure and dropped rather than requeued again.
  attempts?: number
}

/** Total attempts (across however many different credentials) before a
 * recipient's failing send is given up on for good, rather than requeued
 * yet again. Deliberately small and not campaign-configurable for now —
 * this only matters for genuinely flaky/transient failures; a real
 * permanent problem (bad address, content rejection) never reaches this
 * cap at all since 'recipient-rejected' failures aren't requeued in the
 * first place. */
const MAX_SEND_ATTEMPTS = 3

/** Campaigns paused before `retryQueue`/`recipients` carried anything beyond
 * a bare email string persist that old shape in the DB (Campaign.retryQueue
 * is a JSON column) — normalize either shape back into EngineRecipient[] so
 * a Resume on an old paused campaign doesn't crash. */
function normalizeRecipients(raw: unknown): EngineRecipient[] {
  if (!Array.isArray(raw)) return []
  return raw.map((r): EngineRecipient => {
    if (typeof r === 'string') return { email: r }
    if (r && typeof r === 'object' && 'email' in r && typeof (r as { email: unknown }).email === 'string') {
      const rec = r as EngineRecipient
      return { ...rec, attempts: typeof rec.attempts === 'number' ? rec.attempts : 0 }
    }
    return { email: '' }
  }).filter(r => r.email)
}

/** Reads mtaServerIds (current shape) with a fallback to the deprecated
 * singular mtaServerId, so campaigns saved before multi-server support
 * shipped keep resolving to the one server they were already using. */
function normalizeMtaServerIds(settings: CampaignSettings): number[] {
  if (Array.isArray(settings.mtaServerIds) && settings.mtaServerIds.length > 0) return settings.mtaServerIds
  if (settings.mtaServerId) return [settings.mtaServerId]
  return []
}

interface EngineState {
  recipients: EngineRecipient[]
  credentials: EngineCredential[]
  smtp: { host: string, port: number, secure: boolean, noAuth?: boolean }
  // Only populated when sendVia === 'mta' — the selected MTA servers, in the
  // operator's chosen order (rotation order), resolved once at campaign
  // start/resume. `state.smtp` is unused in this mode (host/port/etc are
  // recomputed per-send from whichever server rotation picks — see
  // resolveSendTarget in runOneBatch).
  mtaServers: EngineMtaServer[]
  proxies: EngineProxy[]
  credentialQuota: Record<string, number>
  rrPointer: number
  queueIndex: number
  retryQueue: EngineRecipient[]
  sentCount: number
  failedCount: number
  skippedCount: number
  /** Sink short-link lookup for this run's HTML body, keyed by original
   * href/src — provisioned once per start()/resume() (see
   * ensureCampaignTrackedLinks), not per recipient. Empty maps when
   * tracking is off or there's no HTML body. */
  trackedLinks: CampaignTrackedLinkMaps
  /** Resolved Domain.name when rewriteSenderDomain is on. Null means send
   * each credential's original address. Looked up once per start/resume. */
  senderDomain: string | null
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

/** Same rotation model as pickProxyUrl, applied to MTA servers instead —
 * every rotateEvery successful sends, move to the next server in the
 * operator's chosen list. Decoupled from which credential happens to be
 * sending, and derived purely from state.sentCount so it survives
 * pause/resume with no extra persisted state. */
function pickMtaServer(servers: EngineMtaServer[], sentSoFar: number, rotateEvery?: number): EngineMtaServer | undefined {
  if (servers.length === 0) return undefined
  if (servers.length === 1 || !rotateEvery || rotateEvery <= 0) return servers[0]
  const idx = Math.floor(sentSoFar / rotateEvery) % servers.length
  return servers[idx]
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function rewriteMailbox(email: string, senderDomain: string | null): string {
  return senderDomain ? applySenderDomain(email, senderDomain) : email
}

function buildFrom(cred: EngineCredential, settings: CampaignSettings, senderDomain: string | null): string {
  const fromEmail = rewriteMailbox(settings.fromOverride?.trim() || cred.email, senderDomain)
  const fromName = settings.fromName?.trim() || cred.displayName
  return fromName ? `"${fromName}" <${fromEmail}>` : fromEmail
}

/** Domain name to rewrite the message From address onto, or null when the
 * checkbox is off or no domain is selected. SMTP AUTH stays the original
 * credential. Throws when the checkbox is on and the chosen Domains
 * Transfer row no longer exists. */
export async function resolveSenderDomain(settings: CampaignSettings): Promise<string | null> {
  const enabled = settings.rewriteSenderDomain === true
  const id = Number(settings.senderDomainId)
  if (!enabled || !Number.isFinite(id) || id <= 0) return null
  const domain = await prisma.domain.findUnique({ where: { id } })
  if (!domain) throw new Error('Selected sender domain no longer exists')
  return domain.name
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
    return rows.map(r => ({ id: r.id, email: r.email, pass: r.password, displayName: r.displayName, cooldownUntil: r.cooldownUntil }))
  }

  // Each credential needs its own matching VMTA on *every* selected MTA
  // server (see server/api/mta-servers/[id]/vmtas/sync-sender-list.post.ts)
  // — one relay identity per mailbox per server, since PMTA's own vmta
  // config is static and can't rotate credentials the way this loop
  // otherwise would. Bail out clearly (rather than silently sending some
  // without the right header) if any server hasn't been synced yet.
  const serverIds = normalizeMtaServerIds(settings)
  if (serverIds.length === 0) throw new Error('No MTA server selected for this campaign')

  const vmtas = await prisma.mtaVmta.findMany({
    where: { mtaServerId: { in: serverIds }, senderCredentialId: { in: rows.map(r => r.id) } },
    select: { senderCredentialId: true, mtaServerId: true, name: true }
  })
  const vmtaNameByCredential = new Map<number, Map<number, string>>()
  for (const v of vmtas) {
    if (!v.senderCredentialId) continue
    if (!vmtaNameByCredential.has(v.senderCredentialId)) vmtaNameByCredential.set(v.senderCredentialId, new Map())
    vmtaNameByCredential.get(v.senderCredentialId)!.set(v.mtaServerId, v.name)
  }

  const missing: string[] = []
  for (const r of rows) {
    const byServer = vmtaNameByCredential.get(r.id)
    for (const serverId of serverIds) {
      if (!byServer?.has(serverId)) missing.push(`${r.email} (server #${serverId})`)
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `${missing.length} credential/server combination(s) aren't configured as VMTAs yet `
      + `(${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', ...' : ''}) `
      + '— use "Sync VMTAs" in the campaign editor first.'
    )
  }

  return rows.map(r => ({
    id: r.id,
    email: r.email,
    pass: r.password,
    displayName: r.displayName,
    cooldownUntil: r.cooldownUntil,
    vmtaNameByServer: Object.fromEntries(vmtaNameByCredential.get(r.id) || [])
  }))
}

async function resolveSmtp(settings: CampaignSettings): Promise<{ host: string, port: number, secure: boolean, noAuth?: boolean }> {
  if (!settings.senderListId) throw new Error('No sender list selected for this campaign')
  const senderList = await prisma.senderList.findUnique({ where: { id: settings.senderListId } })
  if (!senderList) throw new Error('Selected sender list no longer exists')
  return { host: senderList.smtpHost, port: senderList.smtpPort, secure: senderList.smtpSecure }
}

/** Resolves every selected MTA server (sendVia === 'mta' only), validating
 * each one still exists and is fully installed (PMTA actually running) —
 * bails out naming exactly which server(s) aren't ready rather than
 * silently dropping them, since a partial rotation across only some of the
 * operator's intended servers would be a silent behavior change, not a
 * safe default. Preserves the operator's chosen order (mirrors
 * resolveProxies) so rotation goes in the order they picked. */
async function resolveMtaServers(settings: CampaignSettings): Promise<EngineMtaServer[]> {
  const ids = normalizeMtaServerIds(settings)
  if (ids.length === 0) throw new Error('No MTA server selected for this campaign')

  const rows = await prisma.mtaServer.findMany({ where: { id: { in: ids } } })
  const byId = new Map(rows.map(r => [r.id, r]))

  const missing = ids.filter(id => !byId.has(id))
  if (missing.length > 0) {
    throw new Error(`Selected MTA server(s) no longer exist (id: ${missing.join(', ')})`)
  }
  const notInstalled = ids.filter(id => byId.get(id)!.status !== 'installed')
  if (notInstalled.length > 0) {
    const names = notInstalled.map(id => byId.get(id)!.name).join(', ')
    throw new Error(`MTA server(s) not installed yet (PMTA isn't running): ${names}`)
  }

  return ids.map(id => ({ id, host: byId.get(id)!.host }))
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
  trackedLinks: CampaignTrackedLinkMaps
): Promise<{ html: string | undefined, token?: string }> {
  if (!settings.html || (!settings.trackOpens && !settings.trackClicks)) return { html: settings.html }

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

  const html = applyTracking(settings.html, token, trackedLinks, {
    trackOpens: !!settings.trackOpens,
    trackClicks: !!settings.trackClicks
  })
  return { html, token }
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
/** Computes the actual SMTP target + (if relaying through an MTA server)
 * which VMTA identity to tag this specific send with. Recomputed fresh for
 * every send (not once per credential group) since MTA-server rotation is
 * based on state.sentCount, decoupled from which credential/group is
 * currently sending — a single credential's group can span a server
 * rotation boundary mid-wave. */
function resolveSendTarget(
  state: EngineState,
  settings: CampaignSettings,
  cred: EngineCredential,
  proxyUrl?: string
): { smtp: { host: string, port: number, secure: boolean, noAuth?: boolean, proxy?: string }, vmtaName?: string } {
  if (settings.sendVia === 'mta') {
    const mtaServer = pickMtaServer(state.mtaServers, state.sentCount, settings.mtaServerRotateEvery)
    if (mtaServer) {
      return {
        smtp: { host: mtaServer.host, port: MTA_RELAY_PORT, secure: false, noAuth: true },
        vmtaName: cred.vmtaNameByServer?.[mtaServer.id]
      }
    }
  }
  return { smtp: { ...state.smtp, proxy: proxyUrl } }
}

/** Pushes a recipient back onto retryQueue for another attempt on a
 * different credential, incrementing its attempts counter — unless it's
 * already exhausted MAX_SEND_ATTEMPTS, in which case it's dropped for good
 * (returns false so the caller can log a final "gave up" message). */
function requeueOrDrop(state: EngineState, recipient: EngineRecipient): boolean {
  const attempts = (recipient.attempts ?? 0) + 1
  if (attempts >= MAX_SEND_ATTEMPTS) return false
  state.retryQueue.push({ ...recipient, attempts })
  return true
}

async function runOneBatch(campaignId: number, settings: CampaignSettings, state: EngineState): Promise<number> {
  const credCount = state.credentials.length
  const baseUrl = (useRuntimeConfig().public?.baseUrl || 'http://localhost:3000').replace(/\/$/, '')
  const baseLinks = {
    unsubscribeUrl: `${baseUrl}/unsubscribe`,
    preferencesUrl: `${baseUrl}/preferences`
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
      // Checked live against Date.now() (not just filtered once at
      // start/resume) so a credential automatically becomes eligible again
      // the instant its cooldown window passes, even mid-run.
      if ((state.credentialQuota[cred.id] ?? 0) > 0 && !isCoolingDown(cred.cooldownUntil)) {
        found = idx
        break
      }
    }
    if (found === -1) break // every credential is out of quota or cooling down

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
    const from = buildFrom(cred, settings, state.senderDomain)
    const headers = parseHeaders(settings.headersRaw)

    for (let i = 0; i < tos.length; i++) {
      const to = tos[i]!
      // Proxy assignment is based on total successful sends so far (across the whole
      // campaign, not per-credential) — picked fresh for each send so rotation can
      // happen mid-wave, and derived from state.sentCount so it's resumable for free.
      const proxyUrl = pickProxyUrl(state.proxies, state.sentCount, settings.proxyRotateEvery)
      const { smtp, vmtaName } = resolveSendTarget(state, settings, cred, proxyUrl)
      // Tag the message so PMTA routes it through this credential's own
      // direct/relay identity instead of whatever its default vmta would
      // be — recomputed every send since which MTA server (and therefore
      // which VMTA) is current can rotate mid-wave, even within one
      // credential's group.
      if (vmtaName) headers['X-Virtual-MTA'] = vmtaName
      else delete headers['X-Virtual-MTA']
      headers.From = from
      delete headers.from
      delete headers.FROM
      try {
        const { html: trackedHtml, token } = await buildTrackedHtml(campaignId, state.runId, settings, to, state.trackedLinks)
        // The offer link is the same shortened Sink URL for every recipient
        // (generated once, up front, in the campaign editor — see
        // offer-link.post.ts), but each recipient's own EmailSend token is
        // still appended here so a click on it is attributable, same as any
        // other tracked link in the body.
        const offerUrl = settings.offerLinkUrl
          ? (token ? `${settings.offerLinkUrl}${settings.offerLinkUrl.includes('?') ? '&' : '?'}t=${encodeURIComponent(token)}` : settings.offerLinkUrl)
          : undefined
        const links = { ...baseLinks, offerUrl }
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
        // A clean send clears any accumulated cooldown backoff on this
        // credential — whatever was causing previous failures (if any) has
        // evidently resolved.
        await recordCredentialSuccess(cred.id)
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
        const classification = classifySendError(err)
        await addLog(campaignId, {
          level: 'error',
          toEmail: to.email,
          credentialEmail: cred.email,
          error: err.message,
          note: `classified as: ${classification.category}`
        })

        if (classification.category === 'ban') {
          state.credentialQuota[cred.id] = 0
          await prisma.senderCredential.updateMany({
            where: { id: cred.id, banned: false },
            data: { banned: true, bannedReason: classification.reason, bannedError: err.message, bannedAt: new Date() }
          })
          await addLog(campaignId, {
            level: 'banned',
            credentialEmail: cred.email,
            error: err.message,
            note: 'credential banned — excluded from the rest of this run and future runs'
          })

          requeueOrDrop(state, to)
          const abandoned = tos.slice(i + 1)
          if (abandoned.length) state.retryQueue.push(...abandoned.map(r => ({ ...r })))
          break // stop sending more on this now-dead credential
        }

        if (classification.category === 'quota' || classification.category === 'connection') {
          const result = await recordCredentialFailure(cred.id, classification.category, classification.reason)
          // Sync in-memory immediately — `cred` is the same object stored
          // in state.credentials, so the live cooldown check in the
          // round-robin picker sees this without waiting for the next
          // start()/resume() to reload credentials from the DB.
          cred.cooldownUntil = result.cooldownUntil

          await addLog(campaignId, {
            level: 'cooldown',
            credentialEmail: cred.email,
            error: err.message,
            note: result.excluded
              ? `credential cooling down for ~${result.cooldownSeconds / 2}s (until ${result.cooldownUntil?.toISOString()}) — not banned, will resume automatically`
              : 'transient quota/connection failure — retrying, not yet excluding this credential (will exclude if it recurs)'
          })

          const requeued = requeueOrDrop(state, to)
          if (!requeued) {
            await addLog(campaignId, { level: 'error', toEmail: to.email, note: `gave up after ${MAX_SEND_ATTEMPTS} attempts across different credentials` })
          }
          // Stop assigning the rest of this wave's recipients to this
          // credential too — even on an unarmed first strike, retrying the
          // exact same overloaded/rate-limited connection again in the
          // same synchronous burst is unlikely to help; the next
          // batch/wave will reconsider it naturally (its quota isn't
          // touched here, only `cooldownUntil` gates it, and that's only
          // set once actually excluded).
          const abandoned = tos.slice(i + 1)
          if (abandoned.length) state.retryQueue.push(...abandoned.map(r => ({ ...r })))
          break
        }

        if (classification.category === 'recipient-rejected') {
          // Not the credential's fault at all — a different credential
          // would fail identically, so this is never requeued. The
          // credential itself is fine; keep sending to the rest of this
          // wave on it normally (no break).
          continue
        }

        // 'transient' — no evidence this is the credential's fault, so
        // don't touch its cooldown state at all. Just requeue this one
        // recipient for another attempt and keep going on this same
        // credential for the rest of the wave.
        const requeued = requeueOrDrop(state, to)
        if (!requeued) {
          await addLog(campaignId, { level: 'error', toEmail: to.email, note: `gave up after ${MAX_SEND_ATTEMPTS} attempts across different credentials` })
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
        // Distinguish a genuinely stuck run (every credential is
        // permanently out of quota, e.g. all banned or all exhausted their
        // perCredential cap) from a merely temporary stall (every
        // remaining credential still has quota left but happens to be
        // cooling down right now — see credentialHealth.ts). The latter
        // should NOT finalize the campaign as done; it should just wait
        // for the shortest cooldown to clear and try again.
        const coolingWithQuota = state.credentials.filter(
          c => (state.credentialQuota[c.id] ?? 0) > 0 && isCoolingDown(c.cooldownUntil)
        )
        if (coolingWithQuota.length > 0) {
          const earliestWakeMs = Math.min(...coolingWithQuota.map(c => c.cooldownUntil!.getTime()))
          const waitMs = Math.max(1000, Math.min(earliestWakeMs - Date.now(), 30000))
          await addLog(campaignId, {
            level: 'batch',
            note: `All available credentials are cooling down right now (${coolingWithQuota.length} affected) — waiting ~${Math.round(waitMs / 1000)}s before retrying`
          })
          await sleep(waitMs)
          continue
        }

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

/** CampaignRun's mtaServerId/mtaServerName columns are singular audit
 * fields (no schema change for multi-server support) — id captures the
 * first selected server (for any existing filtering/display that keys off
 * it), name captures a comma-joined list of every selected server's name so
 * the run history still shows the full picture. */
async function resolveMtaServersAudit(settings: CampaignSettings): Promise<{ id: number | null, name: string | null }> {
  if (settings.sendVia !== 'mta') return { id: null, name: null }
  const ids = normalizeMtaServerIds(settings)
  if (ids.length === 0) return { id: null, name: null }
  const rows = await prisma.mtaServer.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
  const byId = new Map(rows.map(r => [r.id, r.name]))
  const orderedNames = ids.map(id => byId.get(id)).filter((n): n is string => !!n)
  return { id: ids[0] ?? null, name: orderedNames.length > 0 ? orderedNames.join(', ') : null }
}

/** Provisions this run's Sink tracked links (see ensureCampaignTrackedLinks)
 * and returns the lookup maps buildTrackedHtml/applyTracking need. Requires
 * a linkDomainId when tracking is on — same domain used for the offer link,
 * generalized here to "the domain used for this campaign's Sink-shortened
 * template links". */
async function resolveTrackedLinks(campaignId: number, settings: CampaignSettings): Promise<CampaignTrackedLinkMaps> {
  if (!settings.trackOpens && !settings.trackClicks) return { clickLinks: {}, openLinks: {} }
  if (!settings.html) return { clickLinks: {}, openLinks: {} }

  if (!settings.linkDomainId) {
    throw new Error('Open/click tracking is enabled but no link domain is configured — pick one on the campaign editor (Sink section) first')
  }
  const linkDomain = await prisma.linkDomain.findUnique({ where: { id: settings.linkDomainId } })
  if (!linkDomain) {
    throw new Error('The link domain configured for open/click tracking no longer exists — pick another one on the campaign editor first')
  }

  return ensureCampaignTrackedLinks(campaignId, settings.html, linkDomain.domain, {
    trackOpens: !!settings.trackOpens,
    trackClicks: !!settings.trackClicks
  })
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
  const smtp = settings.sendVia === 'mta'
    ? { host: '', port: MTA_RELAY_PORT, secure: false, noAuth: true }
    : await resolveSmtp(settings)
  const mtaServers = settings.sendVia === 'mta' ? await resolveMtaServers(settings) : []
  const proxies = await resolveProxies(settings)
  const mtaServersAudit = await resolveMtaServersAudit(settings)
  const trackedLinks = await resolveTrackedLinks(campaignId, settings)
  const senderDomain = await resolveSenderDomain(settings)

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
      mtaServerId: mtaServersAudit.id,
      mtaServerName: mtaServersAudit.name,
      total: recipients.length
    }
  })

  const state: EngineState = {
    recipients,
    credentials,
    smtp,
    mtaServers,
    proxies,
    credentialQuota: Object.fromEntries(credentials.map(c => [c.id, settings.perCredential])),
    rrPointer: 0,
    queueIndex: 0,
    retryQueue: [],
    sentCount: 0,
    failedCount: 0,
    skippedCount: 0,
    trackedLinks,
    senderDomain,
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
  const smtp = settings.sendVia === 'mta'
    ? { host: '', port: MTA_RELAY_PORT, secure: false, noAuth: true }
    : await resolveSmtp(settings)
  const mtaServers = settings.sendVia === 'mta' ? await resolveMtaServers(settings) : []
  const proxies = await resolveProxies(settings)
  const trackedLinks = await resolveTrackedLinks(campaignId, settings)
  const senderDomain = await resolveSenderDomain(settings)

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
    mtaServers,
    proxies,
    credentialQuota,
    rrPointer: campaign.rrPointer,
    queueIndex: Math.min(campaign.queueIndex, recipients.length),
    retryQueue: normalizeRecipients(campaign.retryQueue),
    sentCount: campaign.sentCount,
    failedCount: campaign.failedCount,
    skippedCount: campaign.skippedCount,
    trackedLinks,
    senderDomain,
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
