<script setup lang="ts">
import { MTA_VMTA_RELAY_PRESETS, findMtaVmtaPreset } from '#shared/utils/mtaVmtaPresets'

interface MtaServerData {
  id: number
  name: string
  host: string
  sshPort: number
  sshUser: string
  pmtaHttpPort: number
  status: string
  installLog: string
  installedAt: string | null
  createdAt: string
  updatedAt: string
  trustedRelayIps: string
  appAuthUsername: string | null
  hasAppAuthPassword: boolean
}

const route = useRoute()
const id = computed(() => Number(route.params.id))
const toast = useToast()

const { data: server, refresh } = await useFetch<MtaServerData>(() => `/api/mta-servers/${id.value}`)

if (!server.value) {
  throw createError({ statusCode: 404, statusMessage: 'Server not found' })
}

const statusColor: Record<string, 'neutral' | 'info' | 'success' | 'error'> = {
  pending: 'neutral',
  installing: 'info',
  installed: 'success',
  failed: 'error'
}

// ---------- Edit connection details ----------

const editForm = reactive({
  name: '',
  host: '',
  sshPort: 22,
  sshUser: 'root',
  sshPassword: '',
  pmtaHttpPort: 8080
})

watch(server, (s) => {
  if (!s) return
  editForm.name = s.name
  editForm.host = s.host
  editForm.sshPort = s.sshPort
  editForm.sshUser = s.sshUser
  editForm.pmtaHttpPort = s.pmtaHttpPort
}, { immediate: true })

const saving = ref(false)
async function saveDetails() {
  saving.value = true
  try {
    const body: Record<string, unknown> = {
      name: editForm.name,
      host: editForm.host,
      sshPort: editForm.sshPort,
      sshUser: editForm.sshUser,
      pmtaHttpPort: editForm.pmtaHttpPort
    }
    if (editForm.sshPassword.trim()) body.sshPassword = editForm.sshPassword
    await $fetch(`/api/mta-servers/${id.value}`, { method: 'PATCH', body })
    editForm.sshPassword = ''
    toast.add({ title: 'Saved', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    saving.value = false
  }
}

// ---------- Test connection ----------

const testing = ref(false)
const testResult = ref<{ ok: boolean, message: string } | null>(null)
async function testConnection() {
  testing.value = true
  testResult.value = null
  try {
    testResult.value = await $fetch(`/api/mta-servers/${id.value}/test-connection`, { method: 'POST' })
  } catch (err: any) {
    testResult.value = { ok: false, message: err?.data?.statusMessage || 'Test failed' }
  } finally {
    testing.value = false
  }
}

// ---------- Install ----------

const installing = ref(false)
async function startInstall() {
  installing.value = true
  try {
    await $fetch(`/api/mta-servers/${id.value}/install`, { method: 'POST' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to start install', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    installing.value = false
  }
}

async function cancelInstall() {
  await $fetch(`/api/mta-servers/${id.value}/cancel-install`, { method: 'POST' })
  await refresh()
}

const logContainer = ref<HTMLElement | null>(null)
function scrollLogToBottom() {
  nextTick(() => {
    if (logContainer.value) logContainer.value.scrollTop = logContainer.value.scrollHeight
  })
}
watch(() => server.value?.installLog, () => scrollLogToBottom())

let pollTimer: ReturnType<typeof setInterval> | undefined
function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(async () => {
    await refresh()
  }, 1500)
}
function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = undefined
  }
}

watch(() => server.value?.status, (status) => {
  if (status === 'installing') startPolling()
  else stopPolling()
}, { immediate: true })

onUnmounted(() => {
  stopPolling()
  stopMonitorAutoReload()
})

const pmtaBaseUrl = computed(() => server.value ? `/api/mta-servers/${server.value.id}/proxy/` : '')

// The very first load uses this src directly. After that, auto-refresh and
// the restart/clear-queue buttons all go through reloadMonitorIframe()
// instead of touching this — see the comment there for why.
const pmtaUrl = computed(() => pmtaBaseUrl.value ? `${pmtaBaseUrl.value}?_=${Date.now()}` : '')

const monitorIframeRef = useTemplateRef('monitorIframeRef')

// Reloads whatever page the iframe is CURRENTLY showing (e.g. PMTA's
// "Queues" tab, if the operator navigated there), rather than resetting it
// back to the monitor's root page. Earlier versions of this instead
// reassigned the iframe's `:src` binding on every refresh tick, which
// forced a hard navigation back to the proxy root every time — meaning any
// in-iframe navigation the operator did (clicking Status/Queues/Domains/
// etc — all real page loads, not client-side routing, since PMTA's monitor
// is an old-school server-rendered app) got silently undone within one
// refresh interval. Since the proxy serves PMTA same-origin (under our own
// app's own domain — see server/utils/mtaServerProxy.ts), the iframe's
// contentWindow is fully accessible (no cross-origin restriction), so we
// can reload its actual current location directly instead.
function reloadMonitorIframe() {
  const iframe = monitorIframeRef.value
  const win = iframe?.contentWindow
  if (!win) return
  try {
    const url = new URL(win.location.href)
    url.searchParams.set('_', String(Date.now()))
    win.location.href = url.toString()
  } catch {
    // Cross-origin or otherwise inaccessible (shouldn't happen given the
    // same-origin proxy, but fall back to a plain reload rather than
    // silently doing nothing) — this only re-fetches whatever's already
    // loaded, so it won't reset navigation either.
    win.location.reload()
  }
}

const autoRefreshEnabled = ref(true)
let monitorReloadTimer: ReturnType<typeof setInterval> | undefined
function startMonitorAutoReload() {
  if (monitorReloadTimer || !autoRefreshEnabled.value) return
  monitorReloadTimer = setInterval(reloadMonitorIframe, 5000)
}
function stopMonitorAutoReload() {
  if (monitorReloadTimer) {
    clearInterval(monitorReloadTimer)
    monitorReloadTimer = undefined
  }
}
watch(autoRefreshEnabled, (enabled) => {
  if (enabled) startMonitorAutoReload()
  else stopMonitorAutoReload()
})

// ---------- Restart pmta / pmtahttp ----------
// Separate buttons since they're independent concerns: pmta is the actual
// mail engine (needs restarting to pick up new/changed vmta configs —
// nothing reloads it automatically), pmtahttp is just its web monitor UI
// and can be restarted without touching mail flow at all.

const restartingPmta = ref(false)
async function restartPmta() {
  restartingPmta.value = true
  try {
    await $fetch(`/api/mta-servers/${id.value}/restart-pmta`, { method: 'POST' })
    toast.add({ title: 'pmta restarted', color: 'success' })
    reloadMonitorIframe()
  } catch (err: any) {
    toast.add({ title: 'Failed to restart pmta', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    restartingPmta.value = false
  }
}

const restartingPmtaHttp = ref(false)
async function restartPmtaHttp() {
  restartingPmtaHttp.value = true
  try {
    await $fetch(`/api/mta-servers/${id.value}/restart-pmtahttp`, { method: 'POST' })
    toast.add({ title: 'pmtahttp restarted', color: 'success' })
    reloadMonitorIframe()
  } catch (err: any) {
    toast.add({ title: 'Failed to restart pmtahttp', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    restartingPmtaHttp.value = false
  }
}

const clearingQueue = ref(false)
async function clearQueue() {
  clearingQueue.value = true
  try {
    await $fetch(`/api/mta-servers/${id.value}/clear-queue`, { method: 'POST' })
    toast.add({ title: 'Queue cleared', color: 'success' })
    reloadMonitorIframe()
  } catch (err: any) {
    toast.add({ title: 'Failed to clear queue', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    clearingQueue.value = false
  }
}

// Raises PMTA's inbound SMTP connection-slot ceiling (total-max-smtp-in),
// plus the matching systemd LimitNOFILE and sysctl fs.file-max/
// net.core.somaxconn bumps — fixes "421 ... out of connection slots"
// errors under heavy campaign concurrency. See
// server/utils/mtaServerInstall.ts's applySmtpListenerConfig.
const applyingSmtpListener = ref(false)
async function applySmtpListener() {
  applyingSmtpListener.value = true
  try {
    await $fetch(`/api/mta-servers/${id.value}/smtp-listener`, { method: 'POST' })
    toast.add({ title: 'Inbound connection limits raised and pmta restarted', color: 'success' })
    await refresh()
    reloadMonitorIframe()
  } catch (err: any) {
    toast.add({ title: 'Failed to apply SMTP listener config', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    applyingSmtpListener.value = false
  }
}

watch(() => server.value?.status, (status) => {
  if (status === 'installed') startMonitorAutoReload()
  else stopMonitorAutoReload()
}, { immediate: true })

// ---------- Trusted relay IPs ----------
// IPs/CIDRs allowed to relay mail through this PMTA without auth (besides
// 127.0.0.1, always implicitly trusted) — see MtaServer.trustedRelayIps and
// server/utils/mtaServerInstall.ts. Applying a new one re-renders + uploads
// pmta_sources.conf and restarts pmta live (no full reinstall needed); the
// Campaign editor's "Add trusted IP" fix-flow uses the same endpoint.
const trustedIpList = computed(() => (server.value?.trustedRelayIps || '')
  .split(/[\n,]/)
  .map(s => s.trim())
  .filter(Boolean))

const newTrustedIp = ref('')
const addingTrustedIp = ref(false)
async function addTrustedIp() {
  const ip = newTrustedIp.value.trim()
  if (!ip) return
  addingTrustedIp.value = true
  try {
    await $fetch(`/api/mta-servers/${id.value}/trusted-ips`, { method: 'POST', body: { ip } })
    newTrustedIp.value = ''
    toast.add({ title: `Trusted ${ip} — pmta restarted`, color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to add trusted IP', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    addingTrustedIp.value = false
  }
}

// ---------- App SMTP-AUTH account ----------
// Real inbound SMTP-AUTH account for apps connecting to this PMTA
// instance (see MtaServer.appAuthUsername's doc comment in schema.prisma
// for why this exists). Saving re-renders/uploads pmta_smtp_users.conf
// and restarts pmta, same shape as trusted IPs above.
const authForm = reactive({ username: '', password: '' })
watch(server, (s) => {
  if (!s) return
  authForm.username = s.appAuthUsername || ''
}, { immediate: true })

const savingAuth = ref(false)
async function saveAuth() {
  savingAuth.value = true
  try {
    const body: Record<string, unknown> = { appAuthUsername: authForm.username }
    if (authForm.password.trim()) body.appAuthPassword = authForm.password
    await $fetch(`/api/mta-servers/${id.value}`, { method: 'PATCH', body })
    authForm.password = ''
    toast.add({ title: 'Saved — pmta restarted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    savingAuth.value = false
  }
}

// ---------- Virtual MTAs (direct + relay sending identities) ----------
// A server can have several named <virtual-mta> blocks — a "direct" one
// sending straight from this VPS's own IP (needs PTR set up at your host),
// and/or "relay" ones that instead forward through an upstream SMTP host
// (Gmail, Seznam, any ESP you have credentials for — no DNS/PTR needed).
// Campaigns pick one per send (X-Virtual-MTA header) — see campaignEngine.ts.

interface MtaVmtaData {
  id: number
  name: string
  label: string | null
  type: 'direct' | 'relay'
  sourceIp: string | null
  heloDomain: string | null
  relayHost: string | null
  relayPort: number | null
  relayUsername: string | null
  hasRelayPassword: boolean
  presetKey: string | null
  needsReview: boolean
  senderCredential: { id: number, email: string, banned: boolean, senderList: { id: number, name: string } } | null
}

const { data: vmtas, refresh: refreshVmtas } = await useFetch<MtaVmtaData[]>(() => `/api/mta-servers/${id.value}/vmtas`)

// VMTAs generated from a Sender List (see "Sync VMTAs" in the campaign
// editor) are grouped by list rather than shown one-by-one — a synced list
// can easily have hundreds of these.
const senderListGroups = computed(() => {
  const groups = new Map<number, { id: number, name: string, vmtas: MtaVmtaData[] }>()
  for (const v of vmtas.value || []) {
    const sl = v.senderCredential?.senderList
    if (!sl) continue
    if (!groups.has(sl.id)) groups.set(sl.id, { id: sl.id, name: sl.name, vmtas: [] })
    groups.get(sl.id)!.vmtas.push(v)
  }
  return [...groups.values()]
})
const manualVmtas = computed(() => (vmtas.value || []).filter(v => !v.senderCredential))
const expandedGroups = reactive<Record<number, boolean>>({})

const vmtaModalOpen = ref(false)
const editingVmta = ref<MtaVmtaData | null>(null)
const vmtaSaving = ref(false)
const vmtaForm = reactive({
  label: '',
  type: 'direct' as 'direct' | 'relay',
  presetKey: '',
  sourceIp: '',
  heloDomain: '',
  relayHost: '',
  relayPort: 587,
  relayUsername: '',
  relayPassword: ''
})

const providerOptions = computed(() => [
  ...MTA_VMTA_RELAY_PRESETS.map(p => ({ label: p.label, value: p.key })),
  { label: 'Custom', value: '' }
])

function applyPreset(key: string) {
  vmtaForm.presetKey = key
  const preset = findMtaVmtaPreset(key)
  if (preset) {
    vmtaForm.relayHost = preset.host
    vmtaForm.relayPort = preset.port
    if (!vmtaForm.label) vmtaForm.label = preset.label
  }
}

function openCreateVmta() {
  editingVmta.value = null
  vmtaForm.label = ''
  vmtaForm.type = 'direct'
  vmtaForm.presetKey = ''
  vmtaForm.sourceIp = ''
  vmtaForm.heloDomain = ''
  vmtaForm.relayHost = ''
  vmtaForm.relayPort = 587
  vmtaForm.relayUsername = ''
  vmtaForm.relayPassword = ''
  vmtaModalOpen.value = true
}

function openEditVmta(vmta: MtaVmtaData) {
  editingVmta.value = vmta
  vmtaForm.label = vmta.label || ''
  vmtaForm.type = vmta.type
  vmtaForm.presetKey = vmta.presetKey || ''
  vmtaForm.sourceIp = vmta.sourceIp || ''
  vmtaForm.heloDomain = vmta.heloDomain || ''
  vmtaForm.relayHost = vmta.relayHost || ''
  vmtaForm.relayPort = vmta.relayPort || 587
  vmtaForm.relayUsername = vmta.relayUsername || ''
  vmtaForm.relayPassword = ''
  vmtaModalOpen.value = true
}

async function saveVmta() {
  vmtaSaving.value = true
  try {
    const body: Record<string, unknown> = { label: vmtaForm.label }
    if (vmtaForm.type === 'direct') {
      body.sourceIp = vmtaForm.sourceIp
      body.heloDomain = vmtaForm.heloDomain
    } else {
      body.relayHost = vmtaForm.relayHost
      body.relayPort = vmtaForm.relayPort
      body.relayUsername = vmtaForm.relayUsername
      body.presetKey = vmtaForm.presetKey || null
      if (vmtaForm.relayPassword.trim()) body.relayPassword = vmtaForm.relayPassword
    }

    let res: { applyError?: string }
    if (editingVmta.value) {
      res = await $fetch(`/api/mta-servers/${id.value}/vmtas/${editingVmta.value.id}`, { method: 'PATCH', body })
    } else {
      body.type = vmtaForm.type
      res = await $fetch(`/api/mta-servers/${id.value}/vmtas`, { method: 'POST', body })
    }

    if (res.applyError) {
      toast.add({ title: 'Saved, but failed to apply to the server', description: res.applyError, color: 'warning' })
    } else {
      toast.add({ title: 'Saved', color: 'success' })
    }
    vmtaModalOpen.value = false
    await refreshVmtas()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    vmtaSaving.value = false
  }
}

const deletingVmta = ref<MtaVmtaData | null>(null)
async function confirmDeleteVmta() {
  if (!deletingVmta.value) return
  try {
    const res = await $fetch<{ applyError?: string }>(`/api/mta-servers/${id.value}/vmtas/${deletingVmta.value.id}`, { method: 'DELETE' })
    toast.add(res.applyError
      ? { title: 'Deleted, but failed to remove from the server', description: res.applyError, color: 'warning' }
      : { title: 'Deleted', color: 'success' })
    await refreshVmtas()
  } catch (err: any) {
    toast.add({ title: 'Delete failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deletingVmta.value = null
  }
}

const reapplyingVmtas = ref(false)
async function reapplyVmtaConfigs() {
  reapplyingVmtas.value = true
  try {
    const res = await $fetch<{ uploaded: number, skipped: number, failed: { name: string, error: string }[] }>(
      `/api/mta-servers/${id.value}/vmtas/apply`,
      { method: 'POST' }
    )
    if (res.failed.length > 0) {
      toast.add({
        title: `Applied with ${res.failed.length} failure(s)`,
        description: `${res.uploaded} uploaded, ${res.skipped} skipped, failed: ${res.failed.slice(0, 5).map(f => f.name).join(', ')}${res.failed.length > 5 ? ', ...' : ''}`,
        color: 'warning'
      })
    } else {
      toast.add({ title: `Applied — ${res.uploaded} uploaded, ${res.skipped} skipped`, color: 'success' })
    }
    await refreshVmtas()
  } catch (err: any) {
    toast.add({ title: 'Failed to reapply', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    reapplyingVmtas.value = false
  }
}

// Live reverse-DNS check for a direct VMTA's source IP — read-only (can't
// fix PTR itself, that's set at your VPS host's control panel), just tells
// you whether it's set up and matches the HELO domain yet.
const ptrChecking = ref<number | null>(null)
const ptrResults = reactive<Record<number, { hostnames: string[], matches: boolean }>>({})
async function checkPtr(vmta: MtaVmtaData) {
  ptrChecking.value = vmta.id
  try {
    const res = await $fetch<{ hostnames: string[], matches: boolean }>(`/api/mta-servers/${id.value}/vmtas/${vmta.id}/ptr-check`)
    ptrResults[vmta.id] = res
  } catch (err: any) {
    toast.add({ title: 'PTR check failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    ptrChecking.value = null
  }
}
</script>

<template>
  <div
    v-if="server"
    class="flex flex-col gap-6"
  >
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-3">
        <UButton
          to="/mta-servers"
          icon="i-lucide-arrow-left"
          variant="ghost"
          color="neutral"
          size="xs"
        />
        <h1 class="text-2xl font-semibold">
          {{ server.name }}
        </h1>
        <UBadge
          :color="statusColor[server.status] || 'neutral'"
          variant="subtle"
        >
          {{ server.status }}
        </UBadge>
      </div>

      <div class="flex items-center gap-2">
        <UButton
          v-if="server.status === 'installing'"
          color="error"
          variant="soft"
          icon="i-lucide-square"
          @click="cancelInstall"
        >
          Cancel install
        </UButton>
        <UButton
          v-else
          icon="i-lucide-download"
          :loading="installing"
          @click="startInstall"
        >
          {{ server.status === 'installed' ? 'Reinstall PMTA' : 'Install PMTA' }}
        </UButton>
      </div>
    </div>

    <UCard>
      <template #header>
        <span class="font-medium">Connection</span>
      </template>
      <div class="flex flex-col gap-4">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <UFormField
            label="Name"
            class="sm:col-span-2"
          >
            <UInput
              v-model="editForm.name"
              class="w-full"
            />
          </UFormField>
          <UFormField label="SSH port">
            <UInput
              v-model.number="editForm.sshPort"
              type="number"
              class="w-full"
            />
          </UFormField>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <UFormField
            label="Host / IP"
            class="sm:col-span-2"
          >
            <UInput
              v-model="editForm.host"
              class="w-full font-mono"
            />
          </UFormField>
          <UFormField label="PMTA monitor port">
            <UInput
              v-model.number="editForm.pmtaHttpPort"
              type="number"
              class="w-full"
            />
          </UFormField>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField label="SSH user">
            <UInput
              v-model="editForm.sshUser"
              class="w-full font-mono"
            />
          </UFormField>
          <UFormField
            label="SSH password"
            hint="Leave blank to keep the current password"
          >
            <UInput
              v-model="editForm.sshPassword"
              type="password"
              class="w-full"
            />
          </UFormField>
        </div>

        <div class="flex items-center gap-2">
          <UButton
            :loading="saving"
            @click="saveDetails"
          >
            Save
          </UButton>
          <UButton
            variant="soft"
            color="neutral"
            icon="i-lucide-zap"
            :loading="testing"
            @click="testConnection"
          >
            Test connection
          </UButton>
          <span
            v-if="testResult"
            class="text-sm"
            :class="testResult.ok ? 'text-success' : 'text-error'"
          >
            {{ testResult.message }}
          </span>
        </div>
      </div>
    </UCard>

    <UCard v-if="server.status === 'installed'">
      <template #header>
        <div class="flex items-center justify-between">
          <span class="font-medium">Virtual MTAs</span>
          <div class="flex items-center gap-2">
            <UButton
              icon="i-lucide-refresh-cw"
              variant="ghost"
              color="neutral"
              size="xs"
              :loading="reapplyingVmtas"
              @click="reapplyVmtaConfigs"
            >
              Reapply configs
            </UButton>
            <UButton
              icon="i-lucide-plus"
              size="xs"
              @click="openCreateVmta"
            >
              Add VMTA
            </UButton>
          </div>
        </div>
      </template>
      <p class="text-sm text-muted mb-3">
        Sending identities available on this PMTA instance — a <span class="font-mono">direct</span> one
        sends straight from this VPS's own IP (needs a matching PTR record at your host), a
        <span class="font-mono">relay</span> one instead forwards through an upstream SMTP host. Campaigns pick
        one per credential per send.
      </p>

      <div
        v-if="senderListGroups.length"
        class="flex flex-col gap-3 mb-3"
      >
        <div
          v-for="group in senderListGroups"
          :key="group.id"
          class="rounded-lg border border-default p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              class="flex items-center gap-2 text-left"
              @click="expandedGroups[group.id] = !expandedGroups[group.id]"
            >
              <UIcon :name="expandedGroups[group.id] ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" />
              <span class="font-medium">{{ group.vmtas.length }} relay VMTAs from "{{ group.name }}"</span>
            </button>
            <NuxtLink
              :to="`/senders/${group.id}`"
              class="text-xs text-primary hover:underline"
            >
              View sender list
            </NuxtLink>
          </div>
          <div
            v-if="expandedGroups[group.id]"
            class="mt-3 max-h-64 overflow-y-auto"
          >
            <table class="w-full text-sm">
              <tbody>
                <tr
                  v-for="vmta in group.vmtas"
                  :key="vmta.id"
                  class="border-b border-default last:border-0"
                >
                  <td class="py-1.5 pr-2 font-mono text-xs">
                    {{ vmta.senderCredential?.email }}
                  </td>
                  <td class="py-1.5 pr-2 text-right">
                    <UBadge
                      v-if="vmta.senderCredential?.banned"
                      color="error"
                      variant="subtle"
                      size="sm"
                    >
                      banned
                    </UBadge>
                  </td>
                  <td class="py-1.5 text-right">
                    <UButton
                      icon="i-lucide-trash-2"
                      variant="ghost"
                      color="error"
                      size="xs"
                      @click="deletingVmta = vmta"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div
        v-if="manualVmtas.length"
        class="flex flex-col gap-3"
      >
        <div
          v-for="vmta in manualVmtas"
          :key="vmta.id"
          class="rounded-lg border border-default p-3 flex flex-col gap-2"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="font-medium">{{ vmta.label || vmta.name }}</span>
              <UBadge
                :color="vmta.type === 'direct' ? 'info' : 'primary'"
                variant="subtle"
                size="sm"
              >
                {{ vmta.type }}
              </UBadge>
              <UBadge
                v-if="vmta.needsReview"
                color="warning"
                variant="subtle"
                size="sm"
              >
                needs review
              </UBadge>
            </div>
            <div class="flex items-center gap-1">
              <UButton
                icon="i-lucide-pencil"
                variant="ghost"
                color="neutral"
                size="xs"
                @click="openEditVmta(vmta)"
              />
              <UButton
                icon="i-lucide-trash-2"
                variant="ghost"
                color="error"
                size="xs"
                @click="deletingVmta = vmta"
              />
            </div>
          </div>

          <div
            v-if="vmta.type === 'direct'"
            class="text-sm text-muted flex flex-col gap-1"
          >
            <span>
              Source IP: <span class="font-mono">{{ vmta.sourceIp || '—' }}</span> ·
              HELO domain: <span class="font-mono">{{ vmta.heloDomain || '—' }}</span>
            </span>
            <div
              v-if="vmta.sourceIp && vmta.heloDomain"
              class="flex items-center gap-2"
            >
              <UButton
                size="xs"
                variant="soft"
                color="neutral"
                :loading="ptrChecking === vmta.id"
                @click="checkPtr(vmta)"
              >
                Check PTR
              </UButton>
              <span
                v-if="ptrResults[vmta.id]"
                class="text-xs"
                :class="ptrResults[vmta.id]!.matches ? 'text-success' : 'text-warning'"
              >
                {{ ptrResults[vmta.id]!.matches
                  ? `✓ PTR matches (${ptrResults[vmta.id]!.hostnames.join(', ')})`
                  : ptrResults[vmta.id]!.hostnames.length
                    ? `PTR set to ${ptrResults[vmta.id]!.hostnames.join(', ')} — doesn't match ${vmta.heloDomain}`
                    : `No PTR record found for ${vmta.sourceIp} — ask your VPS host to set it to ${vmta.heloDomain}`
                }}
              </span>
            </div>
          </div>
          <div
            v-else
            class="text-sm text-muted"
          >
            Relays via <span class="font-mono">{{ vmta.relayHost }}:{{ vmta.relayPort }}</span>
            as <span class="font-mono">{{ vmta.relayUsername }}</span>
          </div>
        </div>
      </div>
      <p
        v-if="!senderListGroups.length && !manualVmtas.length"
        class="text-sm text-muted"
      >
        No virtual MTAs configured yet — add a direct or relay identity above, or sync one from a Sender
        List in the Campaign editor.
      </p>
    </UCard>

    <UCard v-if="server.status === 'installed'">
      <template #header>
        <span class="font-medium">Trusted relay IPs</span>
      </template>
      <div class="flex flex-col gap-3">
        <p class="text-sm text-muted">
          IPs/CIDRs allowed to relay mail through this PMTA without SMTP auth — used when a
          Campaign sends "via MTA Server" instead of a sender list's own SMTP host.
          <span class="font-mono">127.0.0.1</span> is always trusted regardless of this list.
        </p>
        <div
          v-if="trustedIpList.length"
          class="flex flex-wrap gap-2"
        >
          <UBadge
            v-for="ip in trustedIpList"
            :key="ip"
            color="neutral"
            variant="subtle"
            class="font-mono"
          >
            {{ ip }}
          </UBadge>
        </div>
        <p
          v-else
          class="text-sm text-muted"
        >
          No additional trusted IPs yet.
        </p>
        <div class="flex items-center gap-2 max-w-sm">
          <UInput
            v-model="newTrustedIp"
            placeholder="e.g. 203.0.113.10"
            class="w-full font-mono"
            @keyup.enter="addTrustedIp"
          />
          <UButton
            :loading="addingTrustedIp"
            :disabled="!newTrustedIp.trim()"
            @click="addTrustedIp"
          >
            Add
          </UButton>
        </div>
      </div>
    </UCard>

    <UCard v-if="server.status === 'installed'">
      <template #header>
        <span class="font-medium">App SMTP-AUTH account</span>
      </template>
      <div class="flex flex-col gap-3">
        <p class="text-sm text-muted">
          A real inbound SMTP-AUTH account for apps (like ip-warmup) connecting to this PMTA
          instance's public listener. This is required even if the connecting IP is already
          trusted above — PMTA advertises AUTH support regardless, and most SMTP clients will
          always attempt to authenticate once given any credentials, failing outright unless a
          real account exists here. Use the exact same username/password you configure on the
          sending side (e.g. an IpPool row's SMTP credentials in ip-warmup).
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
          <UFormField label="Username">
            <UInput
              v-model="authForm.username"
              class="w-full font-mono"
              placeholder="e.g. ipwarmup-virtvps2"
            />
          </UFormField>
          <UFormField :label="server.hasAppAuthPassword ? 'Password (leave blank to keep current)' : 'Password'">
            <UInput
              v-model="authForm.password"
              type="password"
              class="w-full font-mono"
            />
          </UFormField>
        </div>
        <UButton
          class="self-start"
          :loading="savingAuth"
          @click="saveAuth"
        >
          Save account
        </UButton>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <div class="flex items-center justify-between">
          <span class="font-medium">Install log</span>
          <span
            v-if="server.installedAt"
            class="text-xs text-muted"
          >
            Installed {{ new Date(server.installedAt).toLocaleString() }}
          </span>
        </div>
      </template>
      <pre
        ref="logContainer"
        class="text-xs font-mono bg-elevated/50 rounded-md p-3 max-h-96 overflow-auto whitespace-pre-wrap"
      >{{ server.installLog || 'No install has been run yet.' }}</pre>
    </UCard>

    <UCard v-if="server.status === 'installed'">
      <template #header>
        <div class="flex items-center justify-between">
          <span class="font-medium">PMTA Monitor</span>
          <div class="flex items-center gap-3">
            <div class="flex items-center gap-1.5">
              <USwitch
                v-model="autoRefreshEnabled"
                size="sm"
              />
              <span class="text-xs text-muted">Auto-refresh</span>
            </div>
            <UButton
              icon="i-lucide-refresh-cw"
              variant="ghost"
              color="neutral"
              size="xs"
              @click="reloadMonitorIframe"
            >
              Refresh now
            </UButton>
            <UButton
              icon="i-lucide-power"
              variant="soft"
              color="warning"
              size="xs"
              :loading="restartingPmta"
              @click="restartPmta"
            >
              Restart PMTA
            </UButton>
            <UButton
              icon="i-lucide-power"
              variant="soft"
              color="neutral"
              size="xs"
              :loading="restartingPmtaHttp"
              @click="restartPmtaHttp"
            >
              Restart Monitor
            </UButton>
            <UButton
              icon="i-lucide-trash-2"
              variant="soft"
              color="error"
              size="xs"
              :loading="clearingQueue"
              @click="clearQueue"
            >
              Clear Queue
            </UButton>
            <UButton
              icon="i-lucide-gauge"
              variant="soft"
              color="info"
              size="xs"
              :loading="applyingSmtpListener"
              @click="applySmtpListener"
            >
              Raise inbound connection limit
            </UButton>
            <a
              :href="pmtaBaseUrl"
              target="_blank"
              class="text-xs text-primary hover:underline"
            >
              Open in new tab
            </a>
          </div>
        </div>
      </template>
      <p class="text-xs text-muted mb-2">
        Proxied through this app (so the browser only ever talks to this app's own HTTPS origin —
        PMTA's monitor itself has no TLS support and would otherwise be blocked as mixed content).
        Auto-refreshes every 5s.
      </p>
      <iframe
        ref="monitorIframeRef"
        :src="pmtaUrl"
        class="w-full h-[720px] rounded-md border border-default"
      />
    </UCard>

    <UModal
      v-model:open="vmtaModalOpen"
      :title="editingVmta ? 'Edit VMTA' : 'Add VMTA'"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <UFormField label="Label">
            <UInput
              v-model="vmtaForm.label"
              placeholder="e.g. Gmail relay"
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-if="!editingVmta"
            label="Type"
          >
            <URadioGroup
              v-model="vmtaForm.type"
              orientation="horizontal"
              :items="[{ label: 'Direct', value: 'direct' }, { label: 'Relay', value: 'relay' }]"
            />
          </UFormField>

          <template v-if="vmtaForm.type === 'direct'">
            <UFormField
              label="Source IP"
              hint="A real IP already assigned to this VPS"
            >
              <UInput
                v-model="vmtaForm.sourceIp"
                placeholder="203.0.113.10"
                class="w-full font-mono"
              />
            </UFormField>
            <UFormField
              label="HELO domain"
              hint="Ideally has a PTR record pointing back at the source IP above"
            >
              <UInput
                v-model="vmtaForm.heloDomain"
                placeholder="smtp.mydomain.com"
                class="w-full font-mono"
              />
            </UFormField>
          </template>
          <template v-else>
            <UFormField
              label="Provider"
              hint="Auto-fills the host/port for a known provider — you still supply your own username/app-password"
            >
              <USelectMenu
                :model-value="vmtaForm.presetKey"
                :items="providerOptions"
                value-key="value"
                class="w-full"
                @update:model-value="(v) => applyPreset(v || '')"
              />
            </UFormField>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <UFormField label="Relay host">
                <UInput
                  v-model="vmtaForm.relayHost"
                  placeholder="smtp.gmail.com"
                  class="w-full font-mono"
                />
              </UFormField>
              <UFormField label="Port">
                <UInput
                  v-model.number="vmtaForm.relayPort"
                  type="number"
                  class="w-full"
                />
              </UFormField>
            </div>
            <UFormField label="Username">
              <UInput
                v-model="vmtaForm.relayUsername"
                class="w-full"
              />
            </UFormField>
            <UFormField
              label="Password"
              :hint="editingVmta ? 'Leave blank to keep the current password' : undefined"
            >
              <UInput
                v-model="vmtaForm.relayPassword"
                type="password"
                class="w-full"
              />
            </UFormField>
          </template>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="vmtaModalOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            :loading="vmtaSaving"
            @click="saveVmta"
          >
            Save
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deletingVmta"
      title="Delete VMTA?"
      @update:open="(v) => { if (!v) deletingVmta = null }"
    >
      <template #body>
        <p>Remove "<strong>{{ deletingVmta?.label || deletingVmta?.name }}</strong>" from this server?</p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="deletingVmta = null"
          >
            Cancel
          </UButton>
          <UButton
            color="error"
            @click="confirmDeleteVmta"
          >
            Delete
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
