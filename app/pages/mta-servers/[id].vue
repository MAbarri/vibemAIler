<script setup lang="ts">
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

// The iframe's actual src includes a cache-busting timestamp so we can
// force a real reload on an interval — relying on re-assigning the exact
// same src string doesn't reliably reload an <iframe> across browsers, and
// we can't be sure PMTA's own monitor page refreshes itself (it may, via
// an old-school <meta http-equiv="refresh">, but there's no way to confirm
// that from here, and if any of its status data is instead pulled in via
// JS to a root-relative path we can't rewrite, it wouldn't update without
// a real outer reload anyway).
const monitorReloadKey = ref(0)
const pmtaUrl = computed(() => pmtaBaseUrl.value ? `${pmtaBaseUrl.value}?_=${monitorReloadKey.value}` : '')

let monitorReloadTimer: ReturnType<typeof setInterval> | undefined
function startMonitorAutoReload() {
  if (monitorReloadTimer) return
  monitorReloadTimer = setInterval(() => {
    monitorReloadKey.value++
  }, 5000)
}
function stopMonitorAutoReload() {
  if (monitorReloadTimer) {
    clearInterval(monitorReloadTimer)
    monitorReloadTimer = undefined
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
            <UButton
              icon="i-lucide-refresh-cw"
              variant="ghost"
              color="neutral"
              size="xs"
              @click="monitorReloadKey++"
            >
              Refresh now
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
        :src="pmtaUrl"
        class="w-full h-[720px] rounded-md border border-default"
      />
    </UCard>
  </div>
</template>
