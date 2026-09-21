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

onUnmounted(() => stopPolling())

const pmtaUrl = computed(() => server.value ? `http://${server.value.host}:${server.value.pmtaHttpPort}` : '')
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
          <a
            :href="pmtaUrl"
            target="_blank"
            class="text-xs text-primary hover:underline"
          >
            Open in new tab
          </a>
        </div>
      </template>
      <p class="text-xs text-muted mb-2">
        Served directly from the VPS over plain HTTP — if this app itself is served over HTTPS,
        your browser may block the iframe below (mixed content). Use "Open in new tab" in that case.
      </p>
      <iframe
        :src="pmtaUrl"
        class="w-full h-[720px] rounded-md border border-default"
      />
    </UCard>
  </div>
</template>
