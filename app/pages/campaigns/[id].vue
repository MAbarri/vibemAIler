<script setup lang="ts">
import { applyPlaceholders } from '#shared/utils/placeholders'
import { applySenderDomain } from '#shared/utils/senderDomain'
import { applyTracking } from '#shared/utils/tracking'

interface CampaignSettings {
  listId: number | null
  senderListId: number | null
  proxyIds: number[]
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
  testCredentialId?: number | null
  testTo?: string
  trackOpens?: boolean
  trackClicks?: boolean
  recipientFilter?: 'all' | 'excludeUnsubscribed' | 'openersOnly' | 'clickersOnly'
  offerId?: number | null
  linkDomainId?: number | null
  senderDomainId?: number | null
  rewriteSenderDomain?: boolean
  offerLinkSlug?: string
  offerLinkUrl?: string
  offerLinkCloaking?: boolean
  sendVia?: 'smtp' | 'mta'
  // Deprecated — superseded by mtaServerIds. Kept only so old saved
  // campaigns still load correctly (see normalizedMtaServerIds).
  mtaServerId?: number | null
  mtaServerIds?: number[]
  mtaServerRotateEvery?: number
}

interface CampaignData {
  id: number
  name: string
  status: string
  settings: CampaignSettings
  sentCount: number
  failedCount: number
  skippedCount: number
  openedCount: number
  clickedCount: number
  total: number
  errorMessage: string | null
  list: { id: number, name: string } | null
  senderList: { id: number, name: string } | null
}

interface LogEntry {
  id: number
  level: string
  toEmail: string | null
  credentialEmail: string | null
  messageId: string | null
  error: string | null
  note: string | null
  createdAt: string
}

interface CampaignRun {
  id: number
  status: string
  skipEmails: number
  maxEmails: number
  listName: string | null
  senderListName: string | null
  mtaServerName: string | null
  sentCount: number
  failedCount: number
  skippedCount: number
  openedCount: number
  clickedCount: number
  total: number
  errorMessage: string | null
  startedAt: string
  endedAt: string | null
  trackingSyncStatus: string
  trackingSyncLog: string
  trackingSyncStartedAt: string | null
  trackingSyncEndedAt: string | null
}

const route = useRoute()
const id = computed(() => Number(route.params.id))
const toast = useToast()

const { data: campaign, refresh: refreshCampaign } = await useFetch<CampaignData>(() => `/api/campaigns/${id.value}`)
const { data: runs, refresh: refreshRuns } = await useFetch<{ runs: CampaignRun[] }>(() => `/api/campaigns/${id.value}/runs`)
const { data: lists } = await useFetch<{
  id: number
  name: string
  count: number
  unsubscribedCount: number
  openedCount: number
  clickedCount: number
}[]>('/api/lists')
const { data: senderLists } = await useFetch<{
  id: number
  name: string
  count: number
  bannedCount: number
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
}[]>('/api/senders')
const { data: proxies } = await useFetch<{ id: number, name: string, url: string }[]>('/api/proxies')
const { data: offers } = await useFetch<{ id: number, name: string, status: string, campaignId: number }[]>('/api/offers')
const { data: linkDomains } = await useFetch<{ id: number, domain: string, label: string | null }[]>('/api/link-domains')
const { data: transferDomains } = await useFetch<{ id: number, name: string }[]>('/api/domains')
const { data: mtaServers, refresh: refreshMtaServers } = await useFetch<{
  id: number
  name: string
  host: string
  status: string
  trustedRelayIps: string
}[]>('/api/mta-servers')

const listOptions = computed(() => (lists.value || []).map(l => ({ label: `${l.name} (${l.count})`, value: l.id })))
const selectedList = computed(() => (lists.value || []).find(l => l.id === form.listId))
const senderListOptions = computed(() => (senderLists.value || []).map(s => ({ label: `${s.name} (${s.count - s.bannedCount} active)`, value: s.id })))
const proxyOptions = computed(() => (proxies.value || []).map(p => ({ label: `${p.name} (${p.url.replace(/:\/\/.*@/, '://***@')})`, value: p.id })))
const offerOptions = computed(() => (offers.value || []).map(o => ({ label: `${o.name} (${o.status})`, value: o.id })))
const linkDomainOptions = computed(() => (linkDomains.value || []).map(d => ({ label: d.label ? `${d.domain} — ${d.label}` : d.domain, value: d.id })))
const senderDomainOptions = computed(() => (transferDomains.value || []).map(d => ({ label: d.name, value: d.id })))
const installedMtaServers = computed(() => (mtaServers.value || []).filter(s => s.status === 'installed'))
const mtaServerOptions = computed(() => installedMtaServers.value.map(s => ({ label: `${s.name} (${s.host})`, value: s.id })))
// Preserve the operator's chosen order (matches rotation order in
// campaignEngine.ts), not whatever order the DB/select returned.
const selectedMtaServers = computed(() => {
  const ids = form.mtaServerIds || []
  return ids
    .map(sid => installedMtaServers.value.find(s => s.id === sid))
    .filter((s): s is NonNullable<typeof s> => !!s)
})

const recipientFilterOptions = [
  { label: 'All', value: 'all' },
  { label: 'All but unsubscribers', value: 'excludeUnsubscribed' },
  { label: 'Openers only', value: 'openersOnly' },
  { label: 'Clickers only', value: 'clickersOnly' }
]

const selectedSenderList = computed(() => (senderLists.value || []).find(s => s.id === form.senderListId))
const selectedSenderDomain = computed(() => (transferDomains.value || []).find(d => d.id === form.senderDomainId))

function linkDomainMatchRank(linkHost: string, senderHost: string): number | null {
  const host = linkHost.trim().toLowerCase().replace(/\.$/, '')
  const base = senderHost.trim().toLowerCase().replace(/\.$/, '')
  if (!host || !base) return null
  if (host === base) return 0
  if (host.endsWith(`.${base}`)) return host.split('.').length
  return null
}

const matchingLinkDomain = computed(() => {
  const name = selectedSenderDomain.value?.name
  if (!name) return undefined
  let best: { id: number, domain: string, label: string | null } | undefined
  let bestRank = Infinity
  for (const d of linkDomains.value || []) {
    const rank = linkDomainMatchRank(d.domain, name)
    if (rank == null) continue
    if (rank < bestRank || (rank === bestRank && (!best || d.id < best.id))) {
      best = d
      bestRank = rank
    }
  }
  return best
})
const senderDomainLinkMismatch = computed(() => !!form.senderDomainId && selectedSenderDomain.value && !matchingLinkDomain.value)

// Reka UI's Select (which USelectMenu wraps) reserves an empty string as the
// internal "no selection / show placeholder" sentinel, so an item can't use
// value: '' — doing so breaks the select (it won't open at all). We still
// want '' to mean "use default" everywhere else (server, saved settings), so
// we use a non-empty sentinel here and translate via encodingSelectValue.
const DEFAULT_ENCODING_SENTINEL = '__default__'
const encodingOptions = [
  { label: '(default)', value: DEFAULT_ENCODING_SENTINEL },
  { label: 'quoted-printable', value: 'quoted-printable' },
  { label: 'base64', value: 'base64' },
  { label: '7bit', value: '7bit' },
  { label: '8bit', value: '8bit' }
]

const form = reactive<CampaignSettings>({
  listId: null,
  senderListId: null,
  proxyIds: [],
  proxyRotateEvery: 0,
  fromName: '',
  fromOverride: '',
  subject: '',
  headersRaw: '',
  text: '',
  html: '',
  encoding: '',
  perCredential: 10,
  batchSize: 1,
  delayMs: 3000,
  maxEmails: 0,
  skipEmails: 0,
  monitorEmail: '',
  monitorEvery: 0,
  testCredentialId: null,
  testTo: '',
  trackOpens: false,
  trackClicks: false,
  recipientFilter: 'excludeUnsubscribed',
  offerId: null,
  linkDomainId: null,
  senderDomainId: null,
  rewriteSenderDomain: false,
  offerLinkSlug: '',
  offerLinkUrl: '',
  offerLinkCloaking: true,
  sendVia: 'smtp',
  mtaServerId: null,
  mtaServerIds: [],
  mtaServerRotateEvery: 0
})
const nameEdit = ref('')

const encodingSelectValue = computed({
  get: () => form.encoding || DEFAULT_ENCODING_SENTINEL,
  set: (v: string) => { form.encoding = v === DEFAULT_ENCODING_SENTINEL ? '' : v }
})

// Sync the edit form from the server only when a genuinely different
// campaign is loaded (id changes), not on every periodic refresh of the
// same campaign — otherwise in-progress edits get overwritten every time
// the background poll refetches the campaign (see startPolling below).
watch(() => campaign.value?.id, (newId, oldId) => {
  if (newId === undefined || newId === oldId) return
  const c = campaign.value
  if (!c) return
  nameEdit.value = c.name
  Object.assign(form, c.settings)
  if (!form.proxyIds) form.proxyIds = []
  // Old saved campaigns only have the deprecated singular mtaServerId —
  // normalize to the array shape the rest of the editor now uses.
  if (!Array.isArray(form.mtaServerIds) || form.mtaServerIds.length === 0) {
    form.mtaServerIds = form.mtaServerId ? [form.mtaServerId] : []
  }
  form.senderDomainId = c.settings.senderDomainId ?? null
  form.rewriteSenderDomain = !!c.settings.rewriteSenderDomain
}, { immediate: true })

const editable = computed(() => !['running', 'paused'].includes(campaign.value?.status || ''))

// ---------- Offer link (MaxBounty offer → Sink short link) ----------

const generatingOfferLink = ref(false)
async function generateOfferLink() {
  if (!form.offerId || !form.linkDomainId) return
  generatingOfferLink.value = true
  try {
    const res = await $fetch<{ offerLinkUrl: string }>(`/api/campaigns/${id.value}/offer-link`, {
      method: 'POST',
      body: { offerId: form.offerId, linkDomainId: form.linkDomainId, cloaking: form.offerLinkCloaking }
    })
    form.offerLinkUrl = res.offerLinkUrl
    toast.add({ title: 'Offer link ready', description: res.offerLinkUrl, color: 'success' })
    await refreshCampaign()
  } catch (err: any) {
    toast.add({ title: 'Failed to generate offer link', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    generatingOfferLink.value = false
  }
}

async function copyOfferLink() {
  if (!form.offerLinkUrl) return
  await navigator.clipboard.writeText(form.offerLinkUrl)
  toast.add({ title: 'Copied to clipboard', color: 'success' })
}

const offerLinkDisabledReasons = computed(() => {
  const reasons: string[] = []
  if (!editable.value) reasons.push('Locked while the campaign is running or paused.')
  if (!form.offerId) reasons.push('Select an offer above.')
  if (!form.linkDomainId) reasons.push('Select a link domain above.')
  return reasons
})

const duplicating = ref(false)
async function duplicateCampaign() {
  duplicating.value = true
  try {
    const res = await $fetch<{ id: number }>(`/api/campaigns/${id.value}/duplicate`, { method: 'POST' })
    toast.add({ title: 'Campaign duplicated', color: 'success' })
    await navigateTo(`/campaigns/${res.id}`)
  } catch (err: any) {
    toast.add({ title: 'Failed to duplicate', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    duplicating.value = false
  }
}

const saving = ref(false)
async function saveSettings(silent = false) {
  saving.value = true
  try {
    await $fetch(`/api/campaigns/${id.value}`, { method: 'PATCH', body: { name: nameEdit.value, settings: { ...form } } })
    if (!silent) toast.add({ title: 'Saved', color: 'success' })
    await refreshCampaign()
    return true
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
    return false
  } finally {
    saving.value = false
  }
}

// ---------- Run controls ----------

const acting = ref(false)
async function callAction(action: 'start' | 'pause' | 'resume' | 'cancel') {
  acting.value = true
  try {
    if (action === 'start') {
      const saved = await saveSettings(true)
      if (!saved) return
    }
    await $fetch(`/api/campaigns/${id.value}/${action}`, { method: 'POST' })
    await refreshCampaign()
    await refreshRuns()
    if (action === 'start' || action === 'resume') {
      logs.value = []
      lastLogId.value = 0
    }
  } catch (err: any) {
    toast.add({ title: `Failed to ${action}`, description: err?.data?.statusMessage, color: 'error' })
  } finally {
    acting.value = false
  }
}

// ---------- Live logs ----------

const logs = ref<LogEntry[]>([])
const lastLogId = ref(0)
const logContainer = ref<HTMLElement | null>(null)

async function pollLogs() {
  const res = await $fetch<{ logs: LogEntry[] }>(`/api/campaigns/${id.value}/logs`, {
    query: { afterId: lastLogId.value, limit: 500 }
  })
  if (res.logs.length) {
    logs.value.push(...res.logs)
    lastLogId.value = res.logs[res.logs.length - 1]!.id
    nextTick(() => {
      if (logContainer.value) logContainer.value.scrollTop = logContainer.value.scrollHeight
    })
  }
}

let pollTimer: ReturnType<typeof setInterval> | undefined
function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(async () => {
    await pollLogs()
    await refreshCampaign()
    await refreshRuns()
  }, 1500)
}
function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = undefined
  }
}

// Only keep refetching while a send is actually in progress. This also
// means the campaign object (and therefore the form-sync watcher above)
// stops changing once a run ends, draft/done/cancelled/error pages are
// static, and settings become editable again without a background timer
// fighting with the fields you're editing.
watch(() => campaign.value?.status, (status) => {
  if (status === 'running') startPolling()
  else stopPolling()
}, { immediate: true })

onMounted(async () => {
  await pollLogs()
  for (const run of runs.value?.runs || []) {
    if (run.trackingSyncStatus === 'running') syncingRunIds.value.add(run.id)
  }
  if (syncingRunIds.value.size > 0) ensureTrackingSyncPolling()
})
onUnmounted(() => {
  stopPolling()
  stopTrackingSyncPolling()
})

function logIcon(level: string) {
  switch (level) {
    case 'ok': return { icon: 'i-lucide-check', color: 'text-success' }
    case 'error': return { icon: 'i-lucide-x', color: 'text-error' }
    case 'banned': return { icon: 'i-lucide-shield-off', color: 'text-error font-semibold' }
    case 'cooldown': return { icon: 'i-lucide-timer', color: 'text-warning' }
    case 'monitor': return { icon: 'i-lucide-inbox', color: 'text-primary' }
    case 'monitor-error': return { icon: 'i-lucide-triangle-alert', color: 'text-warning' }
    case 'batch': return { icon: 'i-lucide-package', color: 'text-muted italic' }
    default: return { icon: 'i-lucide-circle', color: 'text-muted' }
  }
}
function logText(l: LogEntry) {
  if (l.level === 'batch') return l.note
  if (l.level === 'monitor') return `monitor copy → ${l.toEmail} (via ${l.credentialEmail}) — ${l.note}`
  if (l.level === 'monitor-error') return `monitor copy FAILED → ${l.toEmail} (via ${l.credentialEmail}) — ${l.error}`
  if (l.level === 'banned') return `${l.credentialEmail} — ${l.note} — ${l.error}`
  if (l.level === 'cooldown') return `${l.credentialEmail} — ${l.note}`
  if (l.level === 'ok') return `${l.toEmail} (via ${l.credentialEmail})`
  return `${l.toEmail} (via ${l.credentialEmail}) — ${l.error}`
}

const progressPct = computed(() => {
  if (!campaign.value || !campaign.value.total) return 0
  const done = campaign.value.sentCount + campaign.value.failedCount
  return Math.round((done / campaign.value.total) * 100)
})

// ---------- Past runs ----------

const runStatusColor: Record<string, string> = {
  running: 'success',
  paused: 'warning',
  done: 'info',
  cancelled: 'neutral',
  error: 'error'
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString()
}

function formatDuration(startedAt: string, endedAt: string | null) {
  const start = new Date(startedAt).getTime()
  const end = endedAt ? new Date(endedAt).getTime() : Date.now()
  const seconds = Math.max(0, Math.round((end - start) / 1000))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return [h, m, s]
    .map((v, i) => (i === 0 && v === 0 ? null : String(v).padStart(2, '0')))
    .filter(v => v !== null)
    .join(':') || '0s'
}

// ---------- Sync openers/clickers (per run) ----------
// Pulls missed opens/clicks straight from Sink's own access log (see
// server/utils/trackingSync.ts) — a background job per run, polled here
// until it settles since it can take a while on a run with heavy
// engagement.

const trackingSyncColor: Record<string, string> = {
  idle: 'neutral',
  running: 'info',
  done: 'success',
  error: 'error'
}

function trackingSyncLabel(run: CampaignRun) {
  switch (run.trackingSyncStatus) {
    case 'running': return 'Syncing…'
    case 'done': return 'Sync'
    case 'error': return 'Retry sync'
    default: return 'Sync'
  }
}

const syncingRunIds = ref(new Set<number>())
let trackingSyncPollTimer: ReturnType<typeof setInterval> | undefined

function stopTrackingSyncPolling() {
  if (trackingSyncPollTimer) {
    clearInterval(trackingSyncPollTimer)
    trackingSyncPollTimer = undefined
  }
}

function ensureTrackingSyncPolling() {
  if (trackingSyncPollTimer) return
  trackingSyncPollTimer = setInterval(async () => {
    await refreshRuns()
    for (const runId of [...syncingRunIds.value]) {
      const run = runs.value?.runs.find(r => r.id === runId)
      if (!run || run.trackingSyncStatus !== 'running') syncingRunIds.value.delete(runId)
    }
    if (syncingRunIds.value.size === 0) stopTrackingSyncPolling()
  }, 1500)
}

async function syncRunTracking(run: CampaignRun) {
  try {
    await $fetch(`/api/campaigns/${id.value}/runs/${run.id}/sync-tracking`, { method: 'POST' })
    syncingRunIds.value.add(run.id)
    ensureTrackingSyncPolling()
    await refreshRuns()
  } catch (err: any) {
    toast.add({ title: 'Sync failed to start', description: err?.data?.statusMessage, color: 'error' })
  }
}

const trackingSyncLogOpen = ref(false)
const trackingSyncLogRunId = ref<number | null>(null)
const trackingSyncLogRun = computed(() => runs.value?.runs.find(r => r.id === trackingSyncLogRunId.value) || null)
function viewTrackingSyncLog(run: CampaignRun) {
  trackingSyncLogRunId.value = run.id
  trackingSyncLogOpen.value = true
}

// ---------- Test send ----------

const testCredentials = ref<{ id: number, email: string, displayName: string, banned: boolean }[]>([])
async function refreshTestCredentials(senderListId: number | null | undefined) {
  testCredentials.value = []
  if (!senderListId) return
  // Unpaginated — sender lists here can have thousands of credentials, and
  // server/api/senders/[id].get.ts (used for the Senders UI table) is
  // capped at 200/page.
  const res = await $fetch<{ credentials: { id: number, email: string, displayName: string }[] }>(`/api/senders/${senderListId}/active-credentials`)
  testCredentials.value = res.credentials.map(c => ({ ...c, banned: false }))
}
watch(() => form.senderListId, senderListId => refreshTestCredentials(senderListId), { immediate: true })

// Keep the saved test credential selection if it's still valid for the
// current sender list; only fall back to the first active credential if
// there's no saved choice or it's no longer present/active.
watch(testCredentials, (creds) => {
  if (!creds.length) {
    form.testCredentialId = null
    return
  }
  const stillValid = creds.some(c => c.id === form.testCredentialId)
  if (!stillValid) form.testCredentialId = creds[0]!.id
})

const testSending = ref(false)
const testResult = ref<{ ok: boolean, message: string } | null>(null)

async function sendTest() {
  testSending.value = true
  testResult.value = null
  try {
    const res = await $fetch<{ ok: boolean, messageId: string, usedCredential: string, trackingToken?: string }>(`/api/campaigns/${id.value}/test-send`, {
      method: 'POST',
      body: { to: form.testTo, credentialId: form.testCredentialId, settingsOverride: form }
    })
    const trackingNote = res.trackingToken
      ? ` — tracking token ${res.trackingToken} (open/click this test email, then check EmailSend for that token)`
      : ''
    testResult.value = { ok: true, message: `Sent via ${res.usedCredential} — ${res.messageId}${trackingNote}` }
  } catch (err: any) {
    testResult.value = { ok: false, message: err?.data?.statusMessage || 'Failed' }
  } finally {
    testSending.value = false
  }
}

const testSendDisabledReasons = computed(() => {
  const reasons: string[] = []
  if (!form.testTo) reasons.push('Enter a "Send test to" email address.')
  if (!form.testCredentialId) reasons.push('No active sender credential available — pick a sender list with active credentials above.')
  reasons.push(...mtaIncompleteReasons.value)
  return reasons
})

// ---------- Hello test (deliverability check with no template content) ----------
// Deliberately hardcoded, generic filler — randomly assembled so consecutive
// test sends differ structurally (subject phrasing, which/how-many body
// sentences, whether a bullet list is present), not just a random suffix
// appended to otherwise-identical content. The point is to isolate whether
// deliverability issues come from the campaign's own template content vs.
// the sending setup itself (credential/domain/IP reputation) — so this is
// plain text only, no links/images/tracking, nothing template-related.
function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!
}
function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}

const HELLO_GREETINGS = ['Hello there', 'Hi', 'Hey', 'Good day', 'Greetings']
const HELLO_TOPICS = ['a quick note', 'checking in', 'a small update', 'just saying hi', 'a friendly hello']
const HELLO_SUBJECT_TEMPLATES = [
  (g: string, t: string) => `${g} — ${t}`,
  (g: string, t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}: ${g.toLowerCase()}`,
  (g: string, t: string) => `${g}, ${t}`,
  (g: string, _t: string) => `${g}!`,
  (_g: string, t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`
]
const HELLO_OPENERS = [
  'Hope this finds you well.',
  'Hope you\'re having a good week.',
  'Just wanted to drop a quick line.',
  'Sending a short note your way.'
]
const HELLO_BODY_SENTENCES = [
  'This is a short, plain test message.',
  'Nothing special here, just a simple check.',
  'This message doesn\'t contain any links or images.',
  'It\'s meant to be as plain and minimal as possible.',
  'No attachments, no tracking, nothing fancy.',
  'Just a handful of ordinary sentences.'
]
const HELLO_BULLET_ITEMS = ['Plain text', 'No links', 'No images', 'No tracking', 'Nothing fancy']
const HELLO_CLOSERS = [
  'Talk soon.',
  'Have a great day.',
  'Take care.',
  'Best.',
  'Thanks for reading.'
]
const HELLO_SIGNATURES = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Morgan']

function generateHelloEmail(): { subject: string, text: string } {
  const greeting = pick(HELLO_GREETINGS)
  const topic = pick(HELLO_TOPICS)
  const subject = pick(HELLO_SUBJECT_TEMPLATES)(greeting, topic)

  const bodySentences = shuffle(HELLO_BODY_SENTENCES).slice(0, 1 + Math.floor(Math.random() * 3))
  const includeBullets = Math.random() < 0.5
  const bullets = includeBullets
    ? `\n\n${shuffle(HELLO_BULLET_ITEMS).slice(0, 2 + Math.floor(Math.random() * 2)).map(i => `- ${i}`).join('\n')}`
    : ''

  const text = [
    `${greeting},`,
    '',
    pick(HELLO_OPENERS),
    bodySentences.join(' '),
    `${bullets}`,
    '',
    `${pick(HELLO_CLOSERS)}`,
    pick(HELLO_SIGNATURES)
  ].filter(line => line !== '').join('\n')

  return { subject, text }
}

const helloTestSending = ref(false)

async function sendHelloTest() {
  helloTestSending.value = true
  testResult.value = null
  try {
    const { subject, text } = generateHelloEmail()
    const res = await $fetch<{ ok: boolean, messageId: string, usedCredential: string }>(`/api/campaigns/${id.value}/test-send`, {
      method: 'POST',
      body: {
        to: form.testTo,
        credentialId: form.testCredentialId,
        settingsOverride: { ...form, subject, text, html: null, trackOpens: false, trackClicks: false }
      }
    })
    testResult.value = { ok: true, message: `Sent hello test via ${res.usedCredential} — ${res.messageId} (subject: "${subject}")` }
  } catch (err: any) {
    testResult.value = { ok: false, message: err?.data?.statusMessage || 'Failed' }
  } finally {
    helloTestSending.value = false
  }
}

// ---------- Test hello all senders ----------
// Sends one unique hello-test email per active credential in the selected
// sender list, sequentially (a real queue, one at a time, not all at
// once) — a deliberate, explicit health check: any credential that fails
// is banned outright (no cooldown/quota nuance like a live campaign send
// gets — see server/utils/credentialHealth.ts), since the whole point of
// running this is "which of my senders are actually working right now".
// Driven entirely client-side (one POST per credential to
// test-hello-one) rather than one big server-side loop, so progress can
// be shown live as each result comes back instead of one long silent wait.
interface HelloAllProgressRow {
  id: number
  email: string
  status: 'pending' | 'running' | 'ok' | 'failed'
  error?: string
}
const helloTestAllSending = ref(false)
const helloTestAllProgress = ref<HelloAllProgressRow[]>([])
const helloTestAllDone = computed(() => helloTestAllProgress.value.filter(r => r.status === 'ok' || r.status === 'failed').length)

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function sendHelloTestAll() {
  // eslint-disable-next-line no-alert -- deliberately blocking confirmation:
  // this can really ban real credentials, not just a dry-run preview.
  if (!confirm('This sends one test email per active credential in the selected sender list, one at a time, and BANS any credential that fails. Continue?')) return

  if (testCredentials.value.length === 0) {
    testResult.value = { ok: false, message: 'No active credentials to test.' }
    return
  }

  helloTestAllSending.value = true
  testResult.value = null
  helloTestAllProgress.value = testCredentials.value.map(c => ({ id: c.id, email: c.email, status: 'pending' }))

  try {
    for (let i = 0; i < helloTestAllProgress.value.length; i++) {
      const row = helloTestAllProgress.value[i]!
      row.status = 'running'
      try {
        const res = await $fetch<{ ok: boolean, error?: string }>(`/api/campaigns/${id.value}/test-hello-one`, {
          method: 'POST',
          body: { to: form.testTo, credentialId: row.id, settingsOverride: form }
        })
        row.status = res.ok ? 'ok' : 'failed'
        row.error = res.error
      } catch (err: any) {
        row.status = 'failed'
        row.error = err?.data?.statusMessage || 'request failed'
      }
      if (i < helloTestAllProgress.value.length - 1) await sleep(400)
    }

    const failed = helloTestAllProgress.value.filter(r => r.status === 'failed')
    testResult.value = {
      ok: failed.length === 0,
      message: failed.length === 0
        ? `All ${helloTestAllProgress.value.length} credential(s) passed.`
        : `${helloTestAllProgress.value.length - failed.length}/${helloTestAllProgress.value.length} passed, ${failed.length} banned.`
    }
    // Sender credentials list (and its "banned" state) lives on a
    // different page — refresh the local active-credentials list here so
    // any newly-banned credential disappears from the picker immediately.
    await refreshTestCredentials(form.senderListId)
  } finally {
    helloTestAllSending.value = false
  }
}


const activeTab = ref('text')

// ---------- Merge tag insert toolbar ----------
// Tracks which field (subject / plain-text body / html body) was last
// focused, so clicking a tag button inserts into the right place. Nuxt UI's
// UInput/UTextarea both expose their underlying native element via
// `inputRef`/`textareaRef` (defineExpose), which is what lets us read/set
// selectionStart/selectionEnd for cursor-position insertion.
type TagTarget = 'subject' | 'text' | 'html'
const lastFocusedField = ref<TagTarget>('text')
const subjectFieldRef = useTemplateRef('subjectFieldRef')
const textFieldRef = useTemplateRef('textFieldRef')
const htmlFieldRef = useTemplateRef('htmlFieldRef')

function fieldRefFor(target: TagTarget) {
  if (target === 'subject') return subjectFieldRef.value
  if (target === 'text') return textFieldRef.value
  return htmlFieldRef.value
}
function formKeyFor(target: TagTarget): 'subject' | 'text' | 'html' {
  return target
}

interface TagButton {
  label: string
  icon: string
  insert: string
}
const tagButtons: TagButton[] = [
  { label: 'Email', icon: 'i-lucide-at-sign', insert: '{{email}}' },
  { label: 'Recipient name', icon: 'i-lucide-user', insert: '{{recipient_name}}' },
  { label: 'Offer link', icon: 'i-lucide-link', insert: '{{offer_link}}' },
  { label: 'Unsubscribe link', icon: 'i-lucide-log-out', insert: '{{unsubscribe_link}}' },
  { label: 'Preferences link', icon: 'i-lucide-settings', insert: '{{preferences_link}}' },
  { label: 'Date', icon: 'i-lucide-calendar', insert: '{{date}}' },
  { label: 'Date +1 day', icon: 'i-lucide-calendar-plus', insert: '{{date+1D}}' },
  { label: 'Date +1 hour', icon: 'i-lucide-clock', insert: '{{date+1H}}' },
  { label: 'Random number', icon: 'i-lucide-hash', insert: '{{random_number:1-100}}' },
  { label: 'Random string', icon: 'i-lucide-case-sensitive', insert: '{{random_string:8}}' },
  { label: 'Random alphanumeric', icon: 'i-lucide-shuffle', insert: '{{random_alphanumeric:12}}' }
]

function insertTag(tag: string) {
  const target = lastFocusedField.value
  const key = formKeyFor(target)
  const current = form[key] || ''
  const fieldComponent = fieldRefFor(target) as { inputRef?: HTMLInputElement | null, textareaRef?: HTMLTextAreaElement | null } | null
  const el = fieldComponent?.inputRef ?? fieldComponent?.textareaRef
  if (el && typeof el.selectionStart === 'number') {
    const start = el.selectionStart
    const end = el.selectionEnd ?? start
    const next = current.slice(0, start) + tag + current.slice(end)
    form[key] = next
    nextTick(() => {
      el.focus()
      const pos = start + tag.length
      el.setSelectionRange(pos, pos)
    })
  } else {
    // No cursor position available (field never focused yet) — just append.
    form[key] = current + tag
  }
}

// ---------- Media picker ----------
// Lets the operator insert a previously-uploaded image's public URL into
// whichever field (subject/text/html) was last focused — reuses the exact
// same insertTag() cursor-insertion machinery as the merge-tag toolbar
// above, just with a media URL string instead of a {{tag}}.
interface MediaPickerRow {
  id: number
  originalName: string
  url: string
  shortUrl: string | null
}
const mediaPickerOpen = ref(false)
const mediaPickerSearch = ref('')
const { data: mediaPickerItems, refresh: refreshMediaPicker } = await useFetch<MediaPickerRow[]>('/api/media', {
  query: computed(() => (mediaPickerSearch.value.trim() ? { q: mediaPickerSearch.value.trim() } : {})),
  immediate: false
})
watch(mediaPickerOpen, (open) => {
  if (open) refreshMediaPicker()
})
function insertMedia(item: MediaPickerRow, useShortUrl = false) {
  insertTag(useShortUrl && item.shortUrl ? item.shortUrl : item.url)
  mediaPickerOpen.value = false
}

// ---------- Preview ----------

const previewOpen = ref(false)
const previewDevice = ref<'desktop' | 'mobile'>('desktop')
const runtimeConfig = useRuntimeConfig()

const previewLinks = computed(() => {
  const baseUrl = (runtimeConfig.public?.baseUrl || 'http://localhost:3000').replace(/\/$/, '')
  return {
    unsubscribeUrl: `${baseUrl}/unsubscribe`,
    preferencesUrl: `${baseUrl}/preferences`,
    offerUrl: form.offerLinkUrl || undefined
  }
})
const previewEmail = computed(() => form.testTo || 'test@example.com')
// Sample value only — real sends fill this from ListRecipient.name.
const previewName = 'Jane Doe'
// Never persisted anywhere — purely to visualize what the real tracking
// rewrite would look like. Real sends look up each URL's actual Sink short
// link (see server/utils/trackedLinks.ts); here we fabricate a stand-in
// domain per URL instead of calling Sink, since the preview has no
// campaignId to provision real tracked links against yet (an unsaved
// campaign can still open this preview).
const previewToken = crypto.randomUUID()
function buildPreviewLinkMap(urls: Set<string>): Record<string, string> {
  const map: Record<string, string> = {}
  for (const url of urls) {
    map[url] = `https://short.example/${btoa(url).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}`
  }
  return map
}
const previewTrackedHtml = computed(() => {
  if (!form.html) return ''
  if (!form.trackOpens && !form.trackClicks) return form.html
  const clickUrls = new Set<string>()
  const openUrls = new Set<string>()
  try {
    const doc = new DOMParser().parseFromString(form.html, 'text/html')
    if (form.trackClicks) {
      doc.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href')?.trim()
        if (href && !/^(mailto:|tel:|#)/i.test(href) && !/{{\s*(email|unsubscribe_link|preferences_link|offer_link)\s*}}/i.test(href)) {
          clickUrls.add(href)
        }
      })
    }
    if (form.trackOpens) {
      doc.querySelectorAll('img[src]').forEach((img) => {
        const src = img.getAttribute('src')?.trim()
        if (src && !/{{\s*(email|unsubscribe_link|preferences_link|offer_link)\s*}}/i.test(src)) {
          openUrls.add(src)
        }
      })
    }
  } catch {
    // ignore — preview just won't show tracked links
  }
  return applyTracking(form.html, previewToken, {
    clickLinks: buildPreviewLinkMap(clickUrls),
    openLinks: buildPreviewLinkMap(openUrls)
  }, {
    trackOpens: !!form.trackOpens,
    trackClicks: !!form.trackClicks
  })
})
const previewTrackedLinkCount = computed(() => {
  if (!form.trackClicks || !form.html) return 0
  const matches = form.html.match(/<a\s[^>]*href=/gi)
  return matches ? matches.length : 0
})
const previewSubject = computed(() => applyPlaceholders(form.subject, previewEmail.value, previewLinks.value, previewName) || '(no subject)')
const previewText = computed(() => applyPlaceholders(form.text, previewEmail.value, previewLinks.value, previewName) || '')
const previewHtml = computed(() => applyPlaceholders(previewTrackedHtml.value, previewEmail.value, previewLinks.value, previewName) || '')

// ---------- Preview: raw MIME source simulation ----------
// Purely for the "View source" toggle — approximates what nodemailer would
// actually put on the wire (headers + Content-Transfer-Encoding-encoded
// body), so the operator can sanity-check how their content survives
// quoted-printable/base64 encoding before sending. Not byte-for-byte
// identical to nodemailer's real output (boundary strings, exact header
// ordering, etc. will differ) — good enough to catch encoding issues.
const viewSource = ref(false)
watch(previewOpen, (open) => {
  if (open) viewSource.value = false
})

// ---------- Save preview screenshot to Media ----------
// Rasterizes the rendered HTML preview iframe client-side (html2canvas) and
// uploads the resulting PNG to the Media library. Rendering fidelity for
// complex email HTML/CSS can be imperfect — this is a known limitation of
// html2canvas, not a bug — good enough for a quick visual record/thumbnail.
const previewIframeRef = useTemplateRef('previewIframeRef')
const savingScreenshot = ref(false)

async function saveScreenshotToMedia() {
  const iframe = previewIframeRef.value
  const doc = iframe?.contentDocument
  if (!doc?.body) {
    toast.add({ title: 'Preview not ready yet', color: 'error' })
    return
  }

  savingScreenshot.value = true
  try {
    const { default: html2canvas } = await import('html2canvas')
    const canvas = await html2canvas(doc.body, { backgroundColor: '#ffffff', useCORS: true })
    const blob: Blob | null = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Failed to render screenshot')

    const filename = `preview-campaign-${route.params.id}-${Date.now()}.png`
    const formData = new FormData()
    formData.append('file', blob, filename)
    await $fetch('/api/media/upload', { method: 'POST', body: formData })

    toast.add({ title: 'Screenshot saved to Media', color: 'success' })
  } catch (err: any) {
    toast.add({ title: 'Failed to save screenshot', description: err?.data?.statusMessage || err?.message, color: 'error' })
  } finally {
    savingScreenshot.value = false
  }
}

function encodeHeaderValue(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (!/[^\x00-\x7F]/.test(value)) return value
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return `=?UTF-8?B?${btoa(binary)}?=`
}

function qpEncodeLine(line: string): string {
  const bytes = new TextEncoder().encode(line)
  let out = ''
  let lineLen = 0
  for (const byte of bytes) {
    const needsEscape = byte === 61 || byte < 32 || byte > 126
    const chunkLen = needsEscape ? 3 : 1
    if (lineLen + chunkLen > 75) {
      out += '=\r\n'
      lineLen = 0
    }
    if (needsEscape) {
      out += '=' + byte.toString(16).toUpperCase().padStart(2, '0')
    } else {
      out += String.fromCharCode(byte)
    }
    lineLen += chunkLen
  }
  return out
}

function quotedPrintableEncode(text: string): string {
  return text.split(/\r?\n/).map(qpEncodeLine).join('\r\n')
}

function base64EncodeWrapped(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  const b64 = btoa(binary)
  const lines: string[] = []
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76))
  return lines.join('\r\n')
}

function encodeBody(text: string, encoding: string): string {
  if (encoding === 'base64') return base64EncodeWrapped(text)
  if (encoding === '7bit' || encoding === '8bit') return text.replace(/\r?\n/g, '\r\n')
  return quotedPrintableEncode(text) // nodemailer's own default when unset
}

function parseHeadersClient(raw?: string): Record<string, string> {
  const headers: Record<string, string> = {}
  if (!raw) return headers
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf(':')
    if (idx === -1) continue
    const name = trimmed.slice(0, idx).trim()
    const value = trimmed.slice(idx + 1).trim()
    if (name) headers[name] = value
  }
  return headers
}

function onSenderDomainChange(v: unknown) {
  const raw = v && typeof v === 'object' && 'value' in v ? (v as { value: unknown }).value : v
  const id = raw == null || raw === '' ? null : Number(raw)
  form.senderDomainId = id != null && Number.isFinite(id) ? id : null
  // Picking a domain only matters if the rewrite is actually enabled - default
  // it on so the selection isn't silently a no-op. Clearing the domain turns
  // the rewrite back off since there's nothing to rewrite onto.
  form.rewriteSenderDomain = form.senderDomainId != null
  const match = matchingLinkDomain.value
  if (match) form.linkDomainId = match.id
}

const previewRawSource = computed(() => {
  const encoding = form.encoding || 'quoted-printable'
  const baseFrom = form.fromOverride?.trim() || 'sender@example.com'
  const fromAddress = form.rewriteSenderDomain && selectedSenderDomain.value
    ? applySenderDomain(baseFrom, selectedSenderDomain.value.name)
    : baseFrom
  const fromDisplay = form.fromName?.trim() ? `"${form.fromName}" <${fromAddress}>` : fromAddress

  const headerLines: string[] = [
    `From: ${fromDisplay}`,
    `To: ${previewEmail.value}`,
    `Subject: ${encodeHeaderValue(previewSubject.value)}`,
    'MIME-Version: 1.0'
  ]
  for (const [name, value] of Object.entries(parseHeadersClient(form.headersRaw))) {
    headerLines.push(`${name}: ${value}`)
  }

  const hasText = !!previewText.value
  const hasHtml = !!previewHtml.value

  if (hasText && hasHtml) {
    const boundary = '----=_NextPart_Preview_0001'
    headerLines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)
    const body = [
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      `Content-Transfer-Encoding: ${encoding}`,
      '',
      encodeBody(previewText.value, encoding),
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      `Content-Transfer-Encoding: ${encoding}`,
      '',
      encodeBody(previewHtml.value, encoding),
      '',
      `--${boundary}--`
    ].join('\r\n')
    return `${headerLines.join('\r\n')}\r\n\r\n${body}`
  }

  const contentType = hasHtml ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8'
  headerLines.push(`Content-Type: ${contentType}`)
  headerLines.push(`Content-Transfer-Encoding: ${encoding}`)
  const body = encodeBody(hasHtml ? previewHtml.value : previewText.value, encoding)
  return `${headerLines.join('\r\n')}\r\n\r\n${body}`
})

// ---------- MTA VMTA sync (one relay identity per sender credential, per server) ----------
// PMTA's own vmta config is static (no per-message credential rotation), so
// each active credential in the selected sender list needs its own matching
// MtaVmta on *every* selected server — see
// server/api/mta-servers/[id]/vmtas/sync-sender-list.post.ts. Campaigns
// can't start until every active credential has one on each selected server.
//
// Status is computed server-side per server (a couple of COUNT queries)
// rather than by fetching every credential/vmta to the client — sender
// lists here can have thousands of rows, so shipping them all down just to
// compute a count doesn't scale (and was the reason the very first version
// of this showed a capped-at-50 status).

const vmtaSyncStatusByServer = reactive<Record<number, { total: number, synced: number }>>({})
async function refreshVmtaSyncStatus(serverId: number) {
  if (!form.senderListId) return
  const status = await $fetch<{ total: number, synced: number }>(`/api/mta-servers/${serverId}/vmtas/sync-status`, {
    query: { senderListId: form.senderListId }
  })
  vmtaSyncStatusByServer[serverId] = status
}
async function refreshAllVmtaSyncStatus() {
  for (const key of Object.keys(vmtaSyncStatusByServer)) {
    vmtaSyncStatusByServer[Number(key)] = { total: 0, synced: 0 }
  }
  if (!form.senderListId) return
  await Promise.all((form.mtaServerIds || []).map(sid => refreshVmtaSyncStatus(sid)))
}
watch([() => form.mtaServerIds?.join(','), () => form.senderListId], refreshAllVmtaSyncStatus, { immediate: true })

function syncedCountFor(serverId: number) {
  return vmtaSyncStatusByServer[serverId]?.synced ?? 0
}
function totalActiveCountFor(serverId: number) {
  return vmtaSyncStatusByServer[serverId]?.total ?? 0
}
function isServerFullySynced(serverId: number) {
  const total = totalActiveCountFor(serverId)
  return total > 0 && syncedCountFor(serverId) === total
}
const vmtasFullySynced = computed(() => {
  const ids = form.mtaServerIds || []
  return ids.length > 0 && ids.every(isServerFullySynced)
})

const mtaModeIncomplete = computed(() => form.sendVia === 'mta' && ((form.mtaServerIds?.length ?? 0) === 0 || !form.senderListId || !vmtasFullySynced.value))

// Breaks mtaModeIncomplete down into the specific unmet condition(s), for
// surfacing under buttons it disables (Send test email / Start campaign)
// so it's clear exactly what's missing instead of just "it's disabled".
const mtaIncompleteReasons = computed(() => {
  const reasons: string[] = []
  if (form.sendVia !== 'mta') return reasons
  if ((form.mtaServerIds?.length ?? 0) === 0) reasons.push('Select at least one MTA server below.')
  if (!form.senderListId) reasons.push('Select a sender list above.')
  if (form.senderListId && (form.mtaServerIds?.length ?? 0) > 0 && !vmtasFullySynced.value) {
    reasons.push('Not all selected MTA servers have fully synced VMTAs yet — sync them below.')
  }
  return reasons
})

const syncingVmtaServerId = ref<number | null>(null)
async function syncMtaVmtas(serverId: number) {
  if (!form.senderListId) return
  syncingVmtaServerId.value = serverId
  try {
    const res = await $fetch<{ created: number, removed: number, applyError?: string }>(`/api/mta-servers/${serverId}/vmtas/sync-sender-list`, {
      method: 'POST',
      body: { senderListId: form.senderListId }
    })
    await refreshVmtaSyncStatus(serverId)
    if (res.applyError) {
      toast.add({ title: `Synced (+${res.created}/-${res.removed}), but failed to apply`, description: res.applyError, color: 'warning' })
    } else {
      toast.add({ title: `Synced — +${res.created} added, -${res.removed} removed`, color: 'success' })
    }
  } catch (err: any) {
    toast.add({ title: 'Sync failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    syncingVmtaServerId.value = null
  }
}

// ---------- MTA relay trust check ----------

// This app relays through PMTA unauthenticated, trusted purely by source IP
// (see MtaServer.trustedRelayIps / server/utils/mtaServerInstall.ts) — so
// whenever MTA servers are selected, check whether *this app server's*
// outbound IP (not the browser's) is already on each selected server's
// trusted list, and offer a one-click fix per server if not.
const myIp = ref<string | null>(null)
const checkingTrust = ref(false)
async function detectMyIp() {
  checkingTrust.value = true
  try {
    const res = await $fetch<{ ip: string }>('/api/utils/my-ip')
    myIp.value = res.ip
  } catch {
    myIp.value = null
  } finally {
    checkingTrust.value = false
  }
}

function isServerTrusted(server: { trustedRelayIps: string }) {
  if (!myIp.value) return true // unknown yet — don't warn prematurely
  const trusted = server.trustedRelayIps
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(Boolean)
  return trusted.includes(myIp.value)
}

watch(() => form.mtaServerIds?.length, (count) => {
  if (count && !myIp.value) detectMyIp()
}, { immediate: true })

const addingTrustedIpServerId = ref<number | null>(null)
async function addTrustedIp(serverId: number) {
  if (!myIp.value) return
  addingTrustedIpServerId.value = serverId
  try {
    await $fetch(`/api/mta-servers/${serverId}/trusted-ips`, {
      method: 'POST',
      body: { ip: myIp.value }
    })
    await refreshMtaServers()
    toast.add({ title: `Trusted ${myIp.value} — pmta restarted`, color: 'success' })
  } catch (err: any) {
    toast.add({ title: 'Failed to add trusted IP', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    addingTrustedIpServerId.value = null
  }
}

// ---------- MTA monitor preview ----------
// One iframe per selected+installed server. Auto-refresh reloads whatever
// page the iframe is CURRENTLY showing (not the monitor's root) so
// navigating PMTA's own tabs (Status/Queues/etc — real page loads, since
// its monitor is old-school server-rendered, not a SPA) survives across
// refreshes — see the identical fix + full rationale in
// app/pages/mta-servers/[id].vue.

const monitorIframeRefs = new Map<number, HTMLIFrameElement>()
function setMonitorIframeRef(serverId: number, el: Element | null) {
  if (el) monitorIframeRefs.set(serverId, el as HTMLIFrameElement)
  else monitorIframeRefs.delete(serverId)
}
function monitorUrlFor(serverId: number) {
  return `/api/mta-servers/${serverId}/proxy/?_=${Date.now()}`
}
function reloadMonitorIframe(serverId: number) {
  const win = monitorIframeRefs.get(serverId)?.contentWindow
  if (!win) return
  try {
    const url = new URL(win.location.href)
    url.searchParams.set('_', String(Date.now()))
    win.location.href = url.toString()
  } catch {
    win.location.reload()
  }
}
function reloadAllMonitorIframes() {
  for (const serverId of monitorIframeRefs.keys()) reloadMonitorIframe(serverId)
}

const mtaMonitorAutoRefreshEnabled = ref(true)
let mtaMonitorTimer: ReturnType<typeof setInterval> | undefined
function startMtaMonitorAutoReload() {
  if (mtaMonitorTimer || !mtaMonitorAutoRefreshEnabled.value || !(form.mtaServerIds?.length)) return
  mtaMonitorTimer = setInterval(reloadAllMonitorIframes, 5000)
}
function stopMtaMonitorAutoReload() {
  if (mtaMonitorTimer) {
    clearInterval(mtaMonitorTimer)
    mtaMonitorTimer = undefined
  }
}
watch(() => form.mtaServerIds?.length, () => {
  stopMtaMonitorAutoReload()
  startMtaMonitorAutoReload()
}, { immediate: true })
watch(mtaMonitorAutoRefreshEnabled, (enabled) => {
  if (enabled) startMtaMonitorAutoReload()
  else stopMtaMonitorAutoReload()
})
onUnmounted(() => {
  stopMtaMonitorAutoReload()
})

const restartingPmtaServerId = ref<number | null>(null)
async function restartPmta(serverId: number) {
  restartingPmtaServerId.value = serverId
  try {
    await $fetch(`/api/mta-servers/${serverId}/restart-pmta`, { method: 'POST' })
    toast.add({ title: 'pmta restarted', color: 'success' })
    reloadMonitorIframe(serverId)
  } catch (err: any) {
    toast.add({ title: 'Failed to restart pmta', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    restartingPmtaServerId.value = null
  }
}

const restartingPmtaHttpServerId = ref<number | null>(null)
async function restartPmtaHttp(serverId: number) {
  restartingPmtaHttpServerId.value = serverId
  try {
    await $fetch(`/api/mta-servers/${serverId}/restart-pmtahttp`, { method: 'POST' })
    toast.add({ title: 'pmtahttp restarted', color: 'success' })
    reloadMonitorIframe(serverId)
  } catch (err: any) {
    toast.add({ title: 'Failed to restart pmtahttp', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    restartingPmtaHttpServerId.value = null
  }
}

const clearingQueueServerId = ref<number | null>(null)
async function clearQueue(serverId: number) {
  clearingQueueServerId.value = serverId
  try {
    await $fetch(`/api/mta-servers/${serverId}/clear-queue`, { method: 'POST' })
    toast.add({ title: 'Queue cleared', color: 'success' })
    reloadMonitorIframe(serverId)
  } catch (err: any) {
    toast.add({ title: 'Failed to clear queue', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    clearingQueueServerId.value = null
  }
}

// ---------- PMTA logs modal ----------
interface VmtaOption { id: number, name: string, label: string | null }
const logsModalServer = ref<{ id: number, name: string } | null>(null)
const logsVmtaOptions = ref<VmtaOption[]>([])
const logsSelectedVmta = ref<string>('') // '' = All VMTAs
const logsLines = ref<string[]>([])
const logsLoading = ref(false)

const logsVmtaSelectItems = computed(() => [
  { label: 'All VMTAs', value: '' },
  ...logsVmtaOptions.value.map(v => ({ label: v.label ? `${v.name} — ${v.label}` : v.name, value: v.name }))
])

async function openLogsModal(server: { id: number, name: string }) {
  logsModalServer.value = server
  logsSelectedVmta.value = ''
  logsLines.value = []
  try {
    logsVmtaOptions.value = await $fetch<VmtaOption[]>(`/api/mta-servers/${server.id}/vmtas`)
  } catch {
    logsVmtaOptions.value = []
  }
  await refreshLogs()
}

async function refreshLogs() {
  if (!logsModalServer.value) return
  logsLoading.value = true
  try {
    const res = await $fetch<{ lines: string[] }>(`/api/mta-servers/${logsModalServer.value.id}/logs`, {
      query: logsSelectedVmta.value ? { vmta: logsSelectedVmta.value } : {}
    })
    logsLines.value = res.lines
  } catch (err) {
    toast.add({ title: 'Failed to load logs', description: (err as { data?: { statusMessage?: string } })?.data?.statusMessage, color: 'error' })
  } finally {
    logsLoading.value = false
  }
}
watch(logsSelectedVmta, () => {
  if (logsModalServer.value) refreshLogs()
})

const scanningBounces = ref(false)
async function scanBouncesNow() {
  if (!logsModalServer.value) return
  scanningBounces.value = true
  try {
    const res = await $fetch<{ scanned: boolean, quotaHits: number }>(`/api/mta-servers/${logsModalServer.value.id}/scan-bounces`, {
      method: 'POST'
    })
    toast.add({
      title: res.quotaHits > 0
        ? `Applied cooldowns for ${res.quotaHits} quota-issues bounce${res.quotaHits === 1 ? '' : 's'}`
        : 'Scan complete — no new quota-issues bounces found',
      color: 'success'
    })
    await refreshLogs()
  } catch (err) {
    toast.add({ title: 'Scan failed', description: (err as { data?: { statusMessage?: string } })?.data?.statusMessage, color: 'error' })
  } finally {
    scanningBounces.value = false
  }
}
</script>

<template>
  <div
    v-if="campaign"
    class="flex flex-col gap-6"
  >
    <div class="flex items-center gap-2">
      <UButton
        icon="i-lucide-arrow-left"
        variant="ghost"
        color="neutral"
        to="/campaigns"
      />
      <UInput
        v-model="nameEdit"
        :disabled="!editable"
        class="text-xl font-semibold flex-1"
        size="lg"
      />
      <UBadge
        :color="({ draft: 'neutral', running: 'success', paused: 'warning', done: 'info', cancelled: 'neutral', error: 'error' }[campaign.status] as any) || 'neutral'"
        variant="subtle"
        size="lg"
      >
        {{ campaign.status }}
      </UBadge>
      <UButton
        icon="i-lucide-copy"
        variant="soft"
        color="neutral"
        :loading="duplicating"
        @click="duplicateCampaign"
      >
        Duplicate
      </UButton>
    </div>

    <UAlert
      v-if="!editable"
      icon="i-lucide-lock"
      color="warning"
      variant="subtle"
      title="Settings are locked while the campaign is running or paused"
      description="Pause and cancel it (or wait for completion) to edit list/sender/message settings."
    />
    <UAlert
      v-if="campaign.status === 'error' && campaign.errorMessage"
      icon="i-lucide-triangle-alert"
      color="error"
      variant="subtle"
      title="Last run errored"
      :description="campaign.errorMessage"
    />

    <!-- Recipients & Senders -->
    <SectionCard title="1. Recipients &amp; Senders">
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <UFormField label="Recipient list">
          <USelectMenu
            :model-value="form.listId ?? undefined"
            :items="listOptions"
            value-key="value"
            :disabled="!editable"
            class="w-full"
            placeholder="Select a list"
            @update:model-value="(v) => (form.listId = v ?? null)"
          />
          <p
            v-if="selectedList"
            class="text-xs text-muted mt-1.5"
          >
            {{ selectedList.count }} all · {{ selectedList.unsubscribedCount }} unsubscribed ·
            {{ selectedList.openedCount }} openers · {{ selectedList.clickedCount }} clickers
          </p>
        </UFormField>
        <UFormField
          label="Recipients"
          hint="Openers/clickers only always exclude unsubscribed too"
        >
          <USelectMenu
            :model-value="form.recipientFilter ?? 'excludeUnsubscribed'"
            :items="recipientFilterOptions"
            value-key="value"
            :disabled="!editable"
            class="w-full"
            @update:model-value="(v) => (form.recipientFilter = (v ?? 'excludeUnsubscribed') as typeof form.recipientFilter)"
          />
        </UFormField>
        <UFormField label="Sender list">
          <USelectMenu
            :model-value="form.senderListId ?? undefined"
            :items="senderListOptions"
            value-key="value"
            :disabled="!editable"
            class="w-full"
            placeholder="Select a sender list"
            @update:model-value="(v) => (form.senderListId = v ?? null)"
          />
        </UFormField>
      </div>

      <div
        v-if="selectedSenderList"
        class="mt-4 flex items-center gap-2 text-sm text-muted"
      >
        <UIcon name="i-lucide-server" class="shrink-0" />
        <span>
          Sends via <span class="font-mono">{{ selectedSenderList.smtpHost }}:{{ selectedSenderList.smtpPort }}</span>
          ({{ selectedSenderList.smtpSecure ? 'implicit TLS' : 'STARTTLS/plain' }})
        </span>
        <NuxtLink
          :to="`/senders/${selectedSenderList.id}`"
          class="text-primary hover:underline"
        >
          edit
        </NuxtLink>
      </div>
    </SectionCard>

    <!-- Sender domain -->
    <SectionCard title="2. Sender domain">
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Pick a domain from Domains Transfer. When a link domain uses that hostname or a
          subdomain of it, the offer-link domain below is selected to match — you can still change it.
        </p>
        <UFormField
          label="Domain"
          class="max-w-md"
        >
          <USelectMenu
            :model-value="form.senderDomainId ?? undefined"
            :items="senderDomainOptions"
            value-key="value"
            :disabled="!editable"
            class="w-full"
            placeholder="Select a domain"
            @update:model-value="onSenderDomainChange"
          />
          <p
            v-if="senderDomainOptions.length === 0"
            class="text-xs text-muted mt-1.5"
          >
            No domains yet. <NuxtLink
              to="/domains"
              class="text-primary hover:underline"
            >Add one</NuxtLink> first.
          </p>
          <p
            v-else-if="senderDomainLinkMismatch"
            class="text-xs text-warning mt-1.5"
          >
            No link domain uses this hostname or a subdomain of it.
          </p>
        </UFormField>
        <UCheckbox
          v-model="form.rewriteSenderDomain"
          :disabled="!editable || !form.senderDomainId"
          label="Change senders domain"
        />
        <p class="text-xs text-muted -mt-2">
          Keeps each sender's local-part and replaces the domain on the From address, so
          email1@original.com sends as email1@{{ selectedSenderDomain?.name || 'selected-domain.com' }}.
          SMTP login stays the original mailbox.
        </p>
        <p
          v-if="form.senderDomainId && !form.rewriteSenderDomain"
          class="text-xs text-warning -mt-2"
        >
          A domain is selected but "Change senders domain" is off, so emails will still send
          from each sender's original domain. Check the box above to actually apply it.
        </p>
      </div>
    </SectionCard>

    <!-- Proxy -->
    <SectionCard title="3. Proxy">
      <div class="flex flex-col gap-4">
        <p
          v-if="form.sendVia === 'mta'"
          class="text-sm text-muted"
        >
          Not applicable while sending via an MTA server (outbound mail already routes through
          that server's own VPS IP) — see section 7.
        </p>
        <UFormField
          label="Proxies"
          hint="none selected = direct connection. Select 2+ to rotate between them."
        >
          <USelectMenu
            v-model="form.proxyIds"
            :items="proxyOptions"
            value-key="value"
            multiple
            :disabled="!editable || form.sendVia === 'mta'"
            class="w-full"
            placeholder="Select proxies (optional)"
          />
        </UFormField>
        <UFormField
          v-if="form.proxyIds.length > 1"
          label="Rotate every N sends"
          hint="switches to the next proxy in the list after this many total successful sends"
          class="max-w-xs"
        >
          <UInput
            v-model.number="form.proxyRotateEvery"
            type="number"
            min="1"
            :disabled="!editable || form.sendVia === 'mta'"
            class="w-full"
          />
        </UFormField>
        <p v-if="proxyOptions.length === 0" class="text-sm text-muted">
          No proxies configured yet. <NuxtLink to="/proxies" class="text-primary hover:underline">Add one</NuxtLink> to use it here.
        </p>
      </div>
    </SectionCard>

    <!-- Offer link -->
    <SectionCard title="4. Offer link (optional)">
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Pick a synced MaxBounty offer and one of your Sink-bound domains, then generate a
          shortened tracking link — use <code>&#123;&#123;offer_link&#125;&#125;</code> anywhere in
          the subject/text/HTML below to insert it. Cloaking is on by default (serves the offer
          inline behind the short link); turn it off if you want a plain redirect instead.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField label="Offer">
            <USelectMenu
              :model-value="form.offerId ?? undefined"
              :items="offerOptions"
              value-key="value"
              :disabled="!editable"
              class="w-full"
              placeholder="Select an offer"
              @update:model-value="(v) => (form.offerId = v ?? null)"
            />
            <p v-if="offerOptions.length === 0" class="text-xs text-muted mt-1.5">
              No offers synced yet. <NuxtLink to="/offers" class="text-primary hover:underline">Sync some</NuxtLink> first.
            </p>
          </UFormField>
          <UFormField label="Link domain">
            <USelectMenu
              :model-value="form.linkDomainId ?? undefined"
              :items="linkDomainOptions"
              value-key="value"
              :disabled="!editable"
              class="w-full"
              placeholder="Select a domain"
              @update:model-value="(v) => (form.linkDomainId = v ?? null)"
            />
            <p v-if="linkDomainOptions.length === 0" class="text-xs text-muted mt-1.5">
              No link domains yet. <NuxtLink to="/link-domains" class="text-primary hover:underline">Add one</NuxtLink> first.
            </p>
          </UFormField>
        </div>
        <UFormField
          label="Cloaking"
          hint="Serves the offer inline behind the short link instead of redirecting — disable to do a plain redirect instead"
        >
          <USwitch
            v-model="form.offerLinkCloaking"
            :disabled="!editable"
          />
        </UFormField>
        <UButton
          class="self-start"
          icon="i-lucide-link"
          :loading="generatingOfferLink"
          :disabled="!editable || !form.offerId || !form.linkDomainId"
          @click="generateOfferLink"
        >
          {{ form.offerLinkUrl ? 'Refresh offer link' : 'Generate offer link' }}
        </UButton>
        <ul
          v-if="offerLinkDisabledReasons.length"
          class="text-xs text-warning flex flex-col gap-0.5 -mt-2"
        >
          <li
            v-for="reason in offerLinkDisabledReasons"
            :key="reason"
          >
            {{ reason }}
          </li>
        </ul>
        <div
          v-if="form.offerLinkUrl"
          class="flex items-center gap-2 rounded-lg border border-default bg-elevated/50 px-3 py-2"
        >
          <span class="text-sm font-mono truncate">{{ form.offerLinkUrl }}</span>
          <UButton
            icon="i-lucide-copy"
            size="xs"
            variant="ghost"
            color="neutral"
            class="ml-auto shrink-0"
            @click="copyOfferLink"
          />
        </div>
      </div>
    </SectionCard>

    <!-- Message -->
    <SectionCard title="5. Message">
      <div class="flex flex-col gap-4">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField
            label="From name"
            hint="optional, defaults to credential's display name"
          >
            <UInput
              v-model="form.fromName"
              :disabled="!editable"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="From address override"
            hint="optional, defaults to credential's email"
          >
            <UInput
              v-model="form.fromOverride"
              :disabled="!editable"
              class="w-full"
            />
          </UFormField>
        </div>

        <UFormField label="Subject">
          <UInput
            ref="subjectFieldRef"
            v-model="form.subject"
            :disabled="!editable"
            placeholder="Supports {{email}}, {{offer_link}}"
            class="w-full"
            @focus="lastFocusedField = 'subject'"
          />
        </UFormField>

        <UFormField
          label="Custom headers"
          hint='One "Name: value" per line'
        >
          <UTextarea
            v-model="form.headersRaw"
            :disabled="!editable"
            :rows="2"
            class="w-full font-mono"
          />
        </UFormField>

        <UFormField
          label="Content-Transfer-Encoding"
          class="max-w-xs"
        >
          <USelectMenu
            v-model="encodingSelectValue"
            :items="encodingOptions"
            value-key="value"
            :disabled="!editable"
            class="w-full"
          />
        </UFormField>

        <UTabs
          v-model="activeTab"
          :items="[{ label: 'Plain text', value: 'text' }, { label: 'HTML source', value: 'html' }]"
        >
          <template #content="{ item }">
            <UTextarea
              v-if="item.value === 'text'"
              ref="textFieldRef"
              v-model="form.text"
              :disabled="!editable"
              :rows="10"
              class="w-full font-mono"
              placeholder="Plain text body. Supports {{email}}, {{offer_link}}."
              @focus="lastFocusedField = 'text'"
            />
            <UTextarea
              v-else
              ref="htmlFieldRef"
              v-model="form.html"
              :disabled="!editable"
              :rows="14"
              class="w-full font-mono"
              placeholder="HTML body. Supports {{email}}, {{offer_link}}."
              @focus="lastFocusedField = 'html'"
            />
          </template>
        </UTabs>

        <div class="flex flex-wrap items-center gap-1.5 pt-1">
          <span class="text-xs text-muted mr-1">Insert tag into {{ lastFocusedField }}:</span>
          <UButton
            v-for="tag in tagButtons"
            :key="tag.insert"
            :icon="tag.icon"
            size="xs"
            variant="soft"
            color="neutral"
            :disabled="!editable"
            @click="insertTag(tag.insert)"
          >
            {{ tag.label }}
          </UButton>
          <UButton
            icon="i-lucide-image"
            size="xs"
            variant="soft"
            color="neutral"
            :disabled="!editable"
            @click="mediaPickerOpen = true"
          >
            Media
          </UButton>
        </div>
        <p
          v-if="!editable"
          class="text-xs text-warning -mt-1.5"
        >
          Locked while the campaign is running or paused.
        </p>

        <UButton
          icon="i-lucide-eye"
          variant="subtle"
          size="sm"
          block
          @click="previewOpen = true"
        >
          Preview message
        </UButton>

        <div class="flex flex-col gap-3 pt-2 border-t border-default">
          <UFormField
            label="Track opens"
            description="Every <img> already in the HTML body is routed through your Sink link domain — an image request is treated as an open. No invisible pixel is injected (those get stripped by mail-client anti-tracking far more often than a normal content image), so a template with no images has no open signal at all."
          >
            <USwitch
              v-model="form.trackOpens"
              :disabled="!editable || !form.html || !form.linkDomainId"
            />
          </UFormField>
          <UFormField
            label="Track clicks"
            description="Rewrites <a href> links in the HTML body to go through your Sink link domain, with a per-recipient identifier appended so each click is still attributable to who sent it."
          >
            <USwitch
              v-model="form.trackClicks"
              :disabled="!editable || !form.html || !form.linkDomainId"
            />
          </UFormField>
          <p
            v-if="!form.html"
            class="text-sm text-muted"
          >
            Add an HTML body above to enable tracking.
          </p>
          <p
            v-else-if="!form.linkDomainId"
            class="text-sm text-muted"
          >
            Select a link domain above (Sink section) to enable tracking — opens/clicks are now
            recorded via your Sink deployment's webhook, not an internal pixel/redirect.
          </p>
        </div>
      </div>
    </SectionCard>

    <!-- Test send -->
    <SectionCard title="6. Test send">
      <div class="flex flex-col gap-4">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField label="Send test using credential">
            <USelectMenu
              :model-value="form.testCredentialId ?? undefined"
              :items="testCredentials.map(c => ({ label: `${c.email}${c.displayName ? ' — ' + c.displayName : ''}`, value: c.id }))"
              value-key="value"
              class="w-full"
              placeholder="Select a credential"
              @update:model-value="(v) => (form.testCredentialId = v ?? null)"
            />
          </UFormField>
          <UFormField label="Send test to">
            <UInput
              v-model="form.testTo"
              type="email"
              placeholder="you@personal-email.com"
              class="w-full"
            />
          </UFormField>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton
            :loading="testSending"
            :disabled="!form.testTo || !form.testCredentialId || mtaModeIncomplete"
            class="self-start"
            @click="sendTest"
          >
            Send test email
          </UButton>
          <UButton
            :loading="helloTestSending"
            :disabled="!form.testTo || !form.testCredentialId || mtaModeIncomplete"
            variant="soft"
            color="neutral"
            class="self-start"
            @click="sendHelloTest"
          >
            Send hello test
          </UButton>
          <UButton
            :loading="helloTestAllSending"
            :disabled="!form.testTo || mtaModeIncomplete"
            variant="soft"
            color="warning"
            class="self-start"
            @click="sendHelloTestAll"
          >
            Test hello all senders
          </UButton>
        </div>
        <p class="text-xs text-muted -mt-2">
          "Send hello test" ignores this campaign's subject/text/HTML entirely and sends a short,
          randomly-varied plain-text "hello" message instead (no links, images, or tracking) — use
          it to check deliverability of your sending setup (credential/domain/IP) independent of
          your actual template content. "Test hello all senders" sends that same kind of message
          once per active credential in the sender list, one at a time — any credential that fails
          is banned immediately (unlike a real campaign send, which uses a self-healing cooldown
          for transient/quota errors instead — see the Senders page).
        </p>
        <ul
          v-if="testSendDisabledReasons.length"
          class="text-xs text-warning flex flex-col gap-0.5 -mt-2"
        >
          <li
            v-for="reason in testSendDisabledReasons"
            :key="reason"
          >
            {{ reason }}
          </li>
        </ul>
        <div
          v-if="helloTestAllProgress.length"
          class="flex flex-col gap-2 rounded-md border border-default p-3"
        >
          <div class="flex items-center justify-between text-xs text-muted">
            <span>Testing senders — {{ helloTestAllDone }}/{{ helloTestAllProgress.length }}</span>
            <UProgress
              :model-value="helloTestAllDone"
              :max="helloTestAllProgress.length"
              class="w-40"
            />
          </div>
          <ul class="flex flex-col gap-1 max-h-56 overflow-auto">
            <li
              v-for="row in helloTestAllProgress"
              :key="row.id"
              class="flex items-center gap-2 text-sm"
            >
              <UIcon
                v-if="row.status === 'pending'"
                name="i-lucide-circle"
                class="text-muted shrink-0"
              />
              <UIcon
                v-else-if="row.status === 'running'"
                name="i-lucide-loader-circle"
                class="text-primary shrink-0 animate-spin"
              />
              <UIcon
                v-else-if="row.status === 'ok'"
                name="i-lucide-check-circle"
                class="text-success shrink-0"
              />
              <UIcon
                v-else
                name="i-lucide-shield-off"
                class="text-error shrink-0"
              />
              <span class="truncate">{{ row.email }}</span>
              <span
                v-if="row.status === 'failed' && row.error"
                class="text-xs text-error truncate"
              >— {{ row.error }}</span>
            </li>
          </ul>
        </div>
        <UAlert
          v-if="testResult"
          :color="testResult.ok ? 'success' : 'error'"
          variant="subtle"
          :description="testResult.message"
        />
      </div>
    </SectionCard>

    <!-- Campaign controls -->
    <SectionCard title="7. Campaign">
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-3 pb-2 border-b border-default">
          <UFormField
            label="Send via"
            hint="MTA Server relays through your own installed PowerMTA instead of connecting directly to the sender list's SMTP host"
          >
            <URadioGroup
              v-model="form.sendVia"
              orientation="horizontal"
              :disabled="!editable"
              :items="[{ label: 'SMTP (sender list)', value: 'smtp' }, { label: 'MTA Server', value: 'mta' }]"
            />
          </UFormField>

          <template v-if="form.sendVia === 'mta'">
            <UFormField
              label="MTA Servers"
              hint="select 2+ to rotate between them"
              class="max-w-lg"
            >
              <USelectMenu
                v-model="form.mtaServerIds"
                :items="mtaServerOptions"
                value-key="value"
                multiple
                :disabled="!editable"
                class="w-full"
                placeholder="Select installed MTA server(s)"
              />
              <p
                v-if="mtaServerOptions.length === 0"
                class="text-xs text-muted mt-1.5"
              >
                No installed MTA servers yet. <NuxtLink to="/mta-servers" class="text-primary hover:underline">Set one up</NuxtLink> first.
              </p>
            </UFormField>

            <UFormField
              v-if="(form.mtaServerIds?.length ?? 0) > 1"
              label="Rotate every N sends"
              hint="switches to the next MTA server in the list after this many total successful sends"
              class="max-w-xs"
            >
              <UInput
                v-model.number="form.mtaServerRotateEvery"
                type="number"
                min="1"
                :disabled="!editable"
                class="w-full"
              />
            </UFormField>

            <div
              v-if="selectedMtaServers.length > 0 && form.senderListId"
              class="flex flex-col gap-2"
            >
              <p class="text-xs text-muted">
                PMTA can't rotate credentials on its own — each active sender credential needs its own relay identity (VMTA) on every selected server.
              </p>
              <div
                v-for="s in selectedMtaServers"
                :key="s.id"
                class="flex items-center gap-3"
              >
                <span class="text-sm font-medium w-40 truncate">{{ s.name }}</span>
                <UBadge
                  :color="isServerFullySynced(s.id) ? 'success' : 'warning'"
                  variant="subtle"
                >
                  {{ syncedCountFor(s.id) }} / {{ totalActiveCountFor(s.id) }} synced
                </UBadge>
                <UButton
                  size="xs"
                  :color="isServerFullySynced(s.id) ? 'neutral' : 'primary'"
                  :variant="isServerFullySynced(s.id) ? 'soft' : 'solid'"
                  :loading="syncingVmtaServerId === s.id"
                  @click="syncMtaVmtas(s.id)"
                >
                  Sync VMTAs
                </UButton>
              </div>
            </div>

            <UAlert
              v-for="s in selectedMtaServers.filter(s => !checkingTrust && !isServerTrusted(s))"
              :key="`trust-${s.id}`"
              icon="i-lucide-shield-alert"
              color="warning"
              variant="subtle"
              :title="`This app's IP (${myIp}) isn't trusted by ${s.name} yet`"
              description="Sends will be rejected until it's added to the server's trusted-relay list."
            >
              <template #actions>
                <UButton
                  size="xs"
                  color="warning"
                  :loading="addingTrustedIpServerId === s.id"
                  @click="addTrustedIp(s.id)"
                >
                  Add trusted IP
                </UButton>
              </template>
            </UAlert>

            <div
              v-if="selectedMtaServers.length > 0"
              class="flex flex-col gap-3"
            >
              <div class="flex items-center gap-1.5">
                <USwitch
                  v-model="mtaMonitorAutoRefreshEnabled"
                  size="sm"
                />
                <span class="text-xs text-muted">Auto-refresh monitors</span>
              </div>
              <div class="flex flex-wrap gap-4">
                <div
                  v-for="s in selectedMtaServers"
                  :key="`monitor-${s.id}`"
                  class="flex flex-col gap-2"
                >
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-sm font-medium">{{ s.name }}</span>
                    <UButton
                      icon="i-lucide-refresh-cw"
                      variant="ghost"
                      color="neutral"
                      size="xs"
                      @click="reloadMonitorIframe(s.id)"
                    >
                      Refresh
                    </UButton>
                    <UButton
                      icon="i-lucide-power"
                      variant="soft"
                      color="warning"
                      size="xs"
                      :loading="restartingPmtaServerId === s.id"
                      @click="restartPmta(s.id)"
                    >
                      Restart PMTA
                    </UButton>
                    <UButton
                      icon="i-lucide-power"
                      variant="soft"
                      color="neutral"
                      size="xs"
                      :loading="restartingPmtaHttpServerId === s.id"
                      @click="restartPmtaHttp(s.id)"
                    >
                      Restart Monitor
                    </UButton>
                    <UButton
                      icon="i-lucide-trash-2"
                      variant="soft"
                      color="error"
                      size="xs"
                      :loading="clearingQueueServerId === s.id"
                      @click="clearQueue(s.id)"
                    >
                      Clear Queue
                    </UButton>
                    <UButton
                      icon="i-lucide-scroll-text"
                      variant="soft"
                      color="neutral"
                      size="xs"
                      @click="openLogsModal(s)"
                    >
                      Open Logs
                    </UButton>
                    <a
                      :href="`/api/mta-servers/${s.id}/proxy/`"
                      target="_blank"
                      class="text-xs text-primary hover:underline"
                    >
                      Open in new tab
                    </a>
                  </div>
                  <div
                    class="rounded-md border border-default overflow-hidden"
                    style="width: 650px; height: 400px;"
                  >
                    <iframe
                      :ref="(el: Element | null) => setMonitorIframeRef(s.id, el)"
                      :src="monitorUrlFor(s.id)"
                      class="w-full h-full"
                      :title="`PMTA monitor — ${s.name}`"
                    />
                  </div>
                </div>
              </div>
            </div>
          </template>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <UFormField
            label="Skip first N"
            hint="optional"
          >
            <UInput
              v-model.number="form.skipEmails"
              type="number"
              min="0"
              :disabled="!editable"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Limit total emails"
            hint="optional"
          >
            <UInput
              v-model.number="form.maxEmails"
              type="number"
              min="0"
              :disabled="!editable"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Emails per credential">
            <UInput
              v-model.number="form.perCredential"
              type="number"
              min="1"
              :disabled="!editable"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Batch size"
            hint="concurrent"
          >
            <UInput
              v-model.number="form.batchSize"
              type="number"
              min="1"
              :disabled="!editable"
              class="w-full"
            />
          </UFormField>
        </div>

        <UFormField
          label="Delay between batches (ms)"
          class="max-w-xs"
        >
          <UInput
            v-model.number="form.delayMs"
            type="number"
            min="0"
            :disabled="!editable"
            class="w-full"
          />
        </UFormField>

        <div class="flex flex-wrap items-start gap-2">
          <div class="flex flex-col gap-1">
            <UButton
              :loading="saving"
              :disabled="!editable"
              @click="saveSettings"
            >
              Save settings
            </UButton>
            <p
              v-if="!editable"
              class="text-xs text-warning"
            >
              Locked while the campaign is running or paused.
            </p>
          </div>

          <div class="flex flex-col gap-1">
            <UButton
              v-if="['draft', 'done', 'cancelled', 'error'].includes(campaign.status)"
              color="primary"
              icon="i-lucide-play"
              :loading="acting"
              :disabled="mtaModeIncomplete"
              @click="callAction('start')"
            >
              Start campaign
            </UButton>
            <ul
              v-if="mtaModeIncomplete && mtaIncompleteReasons.length"
              class="text-xs text-warning flex flex-col gap-0.5"
            >
              <li
                v-for="reason in mtaIncompleteReasons"
                :key="reason"
              >
                {{ reason }}
              </li>
            </ul>
          </div>
          <UButton
            v-if="campaign.status === 'running'"
            color="warning"
            icon="i-lucide-pause"
            :loading="acting"
            @click="callAction('pause')"
          >
            Pause
          </UButton>
          <UButton
            v-if="campaign.status === 'paused'"
            color="primary"
            icon="i-lucide-play"
            :loading="acting"
            @click="callAction('resume')"
          >
            Resume
          </UButton>
          <UButton
            v-if="['running', 'paused'].includes(campaign.status)"
            color="error"
            icon="i-lucide-square"
            :loading="acting"
            @click="callAction('cancel')"
          >
            Cancel
          </UButton>
        </div>

        <div v-if="campaign.total > 0">
          <div class="h-2 rounded bg-elevated overflow-hidden">
            <div
              class="h-full bg-primary transition-all"
              :style="{ width: progressPct + '%' }"
            />
          </div>
          <p class="text-sm text-muted mt-1">
            {{ campaign.sentCount + campaign.failedCount }}/{{ campaign.total }} processed —
            ✅ {{ campaign.sentCount }} sent, ❌ {{ campaign.failedCount }} failed, ⏭ {{ campaign.skippedCount }} skipped
            <template v-if="form.trackOpens || form.trackClicks">
              — 👁 {{ campaign.openedCount }} opened, 🔗 {{ campaign.clickedCount }} clicked
            </template>
          </p>
        </div>

        <div
          ref="logContainer"
          class="max-h-72 overflow-y-auto rounded-md bg-elevated/50 p-3 font-mono text-xs flex flex-col gap-1"
        >
          <div
            v-for="l in logs"
            :key="l.id"
            class="flex items-start gap-2"
            :class="logIcon(l.level).color"
          >
            <UIcon
              :name="logIcon(l.level).icon"
              class="mt-0.5 shrink-0"
            />
            <span>{{ logText(l) }}</span>
          </div>
          <p
            v-if="!logs.length"
            class="text-muted"
          >
            No activity yet.
          </p>
        </div>
      </div>
    </SectionCard>

    <!-- Past runs -->
    <SectionCard title="Past runs">
      <div
        v-if="runs?.runs.length"
        class="overflow-x-auto"
      >
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-muted border-b border-default">
              <th class="py-2 pr-4 font-medium">
                Started
              </th>
              <th class="py-2 pr-4 font-medium">
                Duration
              </th>
              <th class="py-2 pr-4 font-medium">
                Status
              </th>
              <th class="py-2 pr-4 font-medium">
                List / Sender
              </th>
              <th class="py-2 pr-4 font-medium text-right">
                Skip
              </th>
              <th class="py-2 pr-4 font-medium text-right">
                Max
              </th>
              <th class="py-2 pr-4 font-medium text-right">
                Total
              </th>
              <th class="py-2 pr-4 font-medium text-right">
                ✅ Sent
              </th>
              <th class="py-2 pr-4 font-medium text-right">
                ❌ Failed
              </th>
              <th class="py-2 pr-4 font-medium text-right">
                ⏭ Skipped
              </th>
              <th class="py-2 pr-4 font-medium text-right">
                👁 Opened
              </th>
              <th class="py-2 font-medium text-right">
                🔗 Clicked
              </th>
              <th class="py-2 pl-4 font-medium text-right">
                Tracking sync
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in runs.runs"
              :key="r.id"
              class="border-b border-default last:border-0"
            >
              <td class="py-2 pr-4 whitespace-nowrap">
                {{ formatDateTime(r.startedAt) }}
              </td>
              <td class="py-2 pr-4 whitespace-nowrap font-mono">
                {{ formatDuration(r.startedAt, r.endedAt) }}
              </td>
              <td class="py-2 pr-4">
                <UBadge
                  :color="(runStatusColor[r.status] as any) || 'neutral'"
                  variant="subtle"
                  size="sm"
                >
                  {{ r.status }}
                </UBadge>
              </td>
              <td class="py-2 pr-4 whitespace-nowrap text-muted">
                {{ r.listName || '—' }} / {{ r.mtaServerName ? `MTA: ${r.mtaServerName}` : (r.senderListName || '—') }}
              </td>
              <td class="py-2 pr-4 text-right">
                {{ r.skipEmails }}
              </td>
              <td class="py-2 pr-4 text-right">
                {{ r.maxEmails || '—' }}
              </td>
              <td class="py-2 pr-4 text-right">
                {{ r.total }}
              </td>
              <td class="py-2 pr-4 text-right">
                {{ r.sentCount }}
              </td>
              <td class="py-2 pr-4 text-right">
                {{ r.failedCount }}
              </td>
              <td class="py-2 pr-4 text-right">
                {{ r.skippedCount }}
              </td>
              <td class="py-2 pr-4 text-right">
                {{ r.openedCount }}
              </td>
              <td class="py-2 text-right">
                {{ r.clickedCount }}
              </td>
              <td class="py-2 pl-4 text-right">
                <div class="flex items-center justify-end gap-1">
                  <UButton
                    size="xs"
                    variant="ghost"
                    :color="(trackingSyncColor[r.trackingSyncStatus] as any) || 'neutral'"
                    :icon="r.trackingSyncStatus === 'error' ? 'i-lucide-triangle-alert' : 'i-lucide-refresh-cw'"
                    :loading="r.trackingSyncStatus === 'running'"
                    :disabled="r.trackingSyncStatus === 'running'"
                    @click="syncRunTracking(r)"
                  >
                    {{ trackingSyncLabel(r) }}
                  </UButton>
                  <UButton
                    v-if="r.trackingSyncLog"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    icon="i-lucide-file-text"
                    @click="viewTrackingSyncLog(r)"
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-else
        class="text-sm text-muted"
      >
        No runs yet — start the campaign to begin the first one.
      </p>
    </SectionCard>

    <!-- Tracking sync log modal -->
    <UModal
      v-model:open="trackingSyncLogOpen"
      title="Sync openers/clickers log"
      :description="trackingSyncLogRun ? `Run started ${formatDateTime(trackingSyncLogRun.startedAt)}` : ''"
      :ui="{ content: 'max-w-2xl' }"
    >
      <template #body>
        <pre
          class="text-xs font-mono bg-elevated/50 rounded-md p-3 max-h-96 overflow-auto whitespace-pre-wrap"
        >{{ trackingSyncLogRun?.trackingSyncLog || 'No sync has been run yet.' }}</pre>
      </template>
    </UModal>

    <!-- Monitor -->
    <SectionCard title="Inbox monitor">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <UFormField
          label="Monitor email"
          hint="optional — receives periodic copies"
        >
          <UInput
            v-model="form.monitorEmail"
            type="email"
            :disabled="!editable"
            class="w-full"
          />
        </UFormField>
        <UFormField label="Every N sent emails">
          <UInput
            v-model.number="form.monitorEvery"
            type="number"
            min="0"
            :disabled="!editable"
            class="w-full"
          />
        </UFormField>
      </div>
    </SectionCard>

    <!-- Message preview modal -->
    <UModal
      v-model:open="previewOpen"
      title="Message preview"
      :description="previewSubject"
      :ui="{ content: 'max-w-3xl' }"
    >
      <template #body>
        <div class="flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2">
            <p class="text-sm text-muted">
              Subject: <span class="font-medium text-default">{{ previewSubject }}</span>
            </p>
            <div class="flex items-center gap-2 shrink-0">
              <UTabs
                v-if="!viewSource && activeTab === 'html'"
                v-model="previewDevice"
                :items="[{ label: 'Desktop', value: 'desktop', icon: 'i-lucide-monitor' }, { label: 'Mobile', value: 'mobile', icon: 'i-lucide-smartphone' }]"
                size="xs"
              />
              <UButton
                :icon="viewSource ? 'i-lucide-eye' : 'i-lucide-code'"
                size="xs"
                variant="soft"
                color="neutral"
                @click="viewSource = !viewSource"
              >
                {{ viewSource ? 'Rendered view' : 'View source' }}
              </UButton>
              <UButton
                v-if="!viewSource && activeTab === 'html'"
                icon="i-lucide-camera"
                size="xs"
                variant="soft"
                color="neutral"
                :loading="savingScreenshot"
                @click="saveScreenshotToMedia"
              >
                Save screenshot
              </UButton>
            </div>
          </div>

          <div
            v-if="!viewSource && activeTab === 'html' && (form.trackOpens || form.trackClicks)"
            class="flex flex-wrap items-center gap-2"
          >
            <UBadge
              v-if="form.trackOpens"
              color="primary"
              variant="subtle"
              size="sm"
              icon="i-lucide-eye"
            >
              Open pixel included
            </UBadge>
            <UBadge
              v-if="form.trackClicks"
              color="primary"
              variant="subtle"
              size="sm"
              icon="i-lucide-link"
            >
              {{ previewTrackedLinkCount }} link{{ previewTrackedLinkCount === 1 ? '' : 's' }} wrapped for click tracking
            </UBadge>
          </div>

          <template v-if="viewSource">
            <p class="text-xs text-muted">
              Simulated raw MIME source — headers and body encoded per the campaign's Content-Transfer-Encoding setting ({{ form.encoding || 'quoted-printable (default)' }}). Approximate; the real sent message may differ slightly in exact formatting.
            </p>
            <pre class="whitespace-pre-wrap break-all font-mono text-xs max-h-[500px] overflow-y-auto rounded-md border border-default bg-elevated/50 p-3">{{ previewRawSource }}</pre>
          </template>

          <pre
            v-else-if="activeTab === 'text'"
            class="whitespace-pre-wrap font-mono text-sm max-h-[500px] overflow-y-auto rounded-md border border-default bg-elevated/50 p-3"
          >{{ previewText }}</pre>

          <div
            v-else
            class="flex justify-center rounded-md border border-default bg-elevated/50 p-3"
          >
            <iframe
              ref="previewIframeRef"
              :srcdoc="previewHtml"
              sandbox="allow-same-origin"
              class="bg-white rounded border border-default transition-all"
              :class="previewDevice === 'mobile' ? 'w-[390px]' : 'w-full'"
              style="height: 500px"
            />
          </div>
        </div>
      </template>
    </UModal>

    <!-- Media picker modal -->
    <UModal
      v-model:open="mediaPickerOpen"
      title="Insert media"
      :description="`Inserting into: ${lastFocusedField}`"
      :ui="{ content: 'max-w-3xl' }"
    >
      <template #body>
        <div class="flex flex-col gap-3">
          <UInput
            v-model="mediaPickerSearch"
            icon="i-lucide-search"
            placeholder="Search by filename..."
          />
          <div
            v-if="!mediaPickerItems?.length"
            class="text-center py-8 text-muted"
          >
            No images yet. Upload some in the Media library first.
          </div>
          <div
            v-else
            class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[400px] overflow-y-auto"
          >
            <div
              v-for="item in mediaPickerItems"
              :key="item.id"
              class="flex flex-col gap-1 border border-default rounded-lg overflow-hidden hover:border-primary transition-colors"
            >
              <button
                type="button"
                class="aspect-square bg-elevated flex items-center justify-center overflow-hidden"
                :title="item.shortUrl ? 'Insert public URL' : 'Insert URL'"
                @click="insertMedia(item)"
              >
                <img
                  :src="item.url"
                  :alt="item.originalName"
                  class="w-full h-full object-cover"
                >
              </button>
              <span
                class="text-xs px-1.5 truncate"
                :title="item.originalName"
              >
                {{ item.originalName }}
              </span>
              <UButton
                v-if="item.shortUrl"
                size="xs"
                variant="soft"
                color="neutral"
                icon="i-lucide-link"
                class="mx-1.5 mb-1.5 justify-center"
                @click="insertMedia(item, true)"
              >
                Insert short link
              </UButton>
            </div>
          </div>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-between items-center w-full">
          <NuxtLink
            to="/media"
            target="_blank"
            class="text-xs text-primary hover:underline"
          >
            Open Media library
          </NuxtLink>
          <UButton
            variant="ghost"
            color="neutral"
            @click="mediaPickerOpen = false"
          >
            Cancel
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- PMTA logs modal -->
    <UModal
      :open="!!logsModalServer"
      :title="`Bounce logs — ${logsModalServer?.name ?? ''}`"
      description="Last 500 bounce records (last 24h) from PMTA's accounting CSVs — includes the exact SMTP failure reason per bounce. 'Refresh' just re-displays the raw lines below; 'Scan now' actually re-runs the same quota-issues cooldown check the background job does every 15 minutes, applying it immediately instead of waiting."
      :ui="{ content: 'max-w-4xl' }"
      @update:open="(v) => { if (!v) logsModalServer = null }"
    >
      <template #body>
        <div class="flex flex-col gap-3">
          <div class="flex items-center gap-2">
            <USelectMenu
              v-model="logsSelectedVmta"
              :items="logsVmtaSelectItems"
              value-key="value"
              class="w-72"
            />
            <UButton
              icon="i-lucide-refresh-cw"
              variant="soft"
              color="neutral"
              size="sm"
              :loading="logsLoading"
              @click="refreshLogs"
            >
              Refresh
            </UButton>
            <UButton
              icon="i-lucide-search-check"
              variant="soft"
              color="warning"
              size="sm"
              :loading="scanningBounces"
              @click="scanBouncesNow"
            >
              Scan now
            </UButton>
            <span class="text-xs text-muted ml-auto">{{ logsLines.length }} line{{ logsLines.length === 1 ? '' : 's' }}</span>
          </div>
          <pre class="whitespace-pre font-mono text-xs max-h-[500px] overflow-auto rounded-md border border-default bg-elevated/50 p-3">{{ logsLines.length ? logsLines.join('\n') : (logsLoading ? 'Loading…' : 'No bounces found in the last 24h.') }}</pre>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="logsModalServer = null"
          >
            Close
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
