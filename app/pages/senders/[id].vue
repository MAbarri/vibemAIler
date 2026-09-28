<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

const route = useRoute()
const id = computed(() => Number(route.params.id))
const toast = useToast()

interface CredentialRow {
  id: number
  email: string
  username: string
  displayName: string
  banned: boolean
  bannedReason: string | null
  bannedError: string | null
  bannedAt: string | null
  // Soft, self-healing exclusion — distinct from banned (see
  // server/utils/credentialHealth.ts). Non-null cooldownUntil doesn't
  // necessarily mean "currently excluded" — a credential can be armed
  // (first-strike, cooldownReason set) without cooldownUntil actually
  // being in the future yet; only a future cooldownUntil means excluded.
  cooldownUntil: string | null
  cooldownReason: string | null
}

const page = ref(1)
const pageSize = 50

const { data, refresh, pending } = await useFetch<{
  id: number
  name: string
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  total: number
  page: number
  pageSize: number
  credentials: CredentialRow[]
}>(() => `/api/senders/${id.value}`, {
  query: computed(() => ({ page: page.value, pageSize }))
})

const nameEdit = ref('')
watchEffect(() => { if (data.value) nameEdit.value = data.value.name })

async function saveName() {
  if (!nameEdit.value.trim() || nameEdit.value === data.value?.name) return
  try {
    await $fetch(`/api/senders/${id.value}`, { method: 'PATCH', body: { name: nameEdit.value } })
    toast.add({ title: 'Renamed', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Rename failed', description: err?.data?.statusMessage, color: 'error' })
  }
}

const smtpForm = reactive({ host: '', port: 587, secure: false })
watchEffect(() => {
  if (data.value) {
    smtpForm.host = data.value.smtpHost
    smtpForm.port = data.value.smtpPort
    smtpForm.secure = data.value.smtpSecure
  }
})

const savingSmtp = ref(false)
async function saveSmtp() {
  savingSmtp.value = true
  try {
    await $fetch(`/api/senders/${id.value}`, {
      method: 'PATCH',
      body: { smtpHost: smtpForm.host, smtpPort: smtpForm.port, smtpSecure: smtpForm.secure }
    })
    toast.add({ title: 'SMTP settings saved', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    savingSmtp.value = false
  }
}

const uploadFile = ref<File | null>(null)
const uploading = ref(false)
async function uploadCsv() {
  if (!uploadFile.value) return
  uploading.value = true
  try {
    const content = await uploadFile.value.text()
    const res = await $fetch<{ inserted: number }>(`/api/senders/${id.value}/upload`, { method: 'POST', body: { content } })
    toast.add({ title: `Added ${res.inserted} credentials`, color: 'success' })
    uploadFile.value = null
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Upload failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    uploading.value = false
  }
}

async function unban(cred: CredentialRow) {
  try {
    await $fetch(`/api/senders/${id.value}/credentials/${cred.id}/unban`, { method: 'POST' })
    toast.add({ title: `${cred.email} unbanned`, color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Unban failed', description: err?.data?.statusMessage, color: 'error' })
  }
}

// A credential can be "armed" (cooldownReason set, from a first-strike
// failure) without actually being excluded yet — see
// server/utils/credentialHealth.ts's escalation policy. Only a
// cooldownUntil that's still in the future means it's genuinely excluded
// from sending right now.
function isCoolingDown(cred: CredentialRow): boolean {
  return !!cred.cooldownUntil && new Date(cred.cooldownUntil).getTime() > Date.now()
}
function cooldownRemaining(cred: CredentialRow): string {
  if (!cred.cooldownUntil) return ''
  const ms = new Date(cred.cooldownUntil).getTime() - Date.now()
  if (ms <= 0) return '0s'
  const seconds = Math.ceil(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  return `${Math.ceil(seconds / 60)}m`
}

const unbanningAll = ref(false)
async function unbanAll() {
  unbanningAll.value = true
  try {
    const res = await $fetch<{ count: number }>(`/api/senders/${id.value}/unban-all`, { method: 'POST' })
    toast.add({ title: `Unbanned ${res.count} credential${res.count === 1 ? '' : 's'}`, color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Unban all failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    unbanningAll.value = false
  }
}

const deleteTarget = ref<CredentialRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/senders/${id.value}/credentials/${deleteTarget.value.id}`, { method: 'DELETE' })
    await refresh()
  } finally {
    deleteTarget.value = null
  }
}

const columns: TableColumn<CredentialRow>[] = [
  { accessorKey: 'email', header: 'Email' },
  { accessorKey: 'displayName', header: 'Display name' },
  { accessorKey: 'banned', header: 'Status' },
  { id: 'actions', header: '' }
]
</script>

<template>
  <div
    v-if="data"
    class="flex flex-col gap-6"
  >
    <div class="flex items-center gap-2">
      <UButton
        icon="i-lucide-arrow-left"
        variant="ghost"
        color="neutral"
        to="/senders"
      />
      <h1 class="text-2xl font-semibold">
        {{ data.name }}
      </h1>
      <UBadge
        color="neutral"
        variant="subtle"
      >
        {{ data.total }} credentials
      </UBadge>
    </div>

    <UCard>
      <template #header>
        <span class="font-medium">Settings</span>
      </template>
      <div class="flex flex-col gap-4">
        <UFormField label="Name">
          <div class="flex gap-2">
            <UInput
              v-model="nameEdit"
              class="flex-1"
            />
            <UButton @click="saveName">
              Save
            </UButton>
          </div>
        </UFormField>

        <UFormField
          label="Upload more credentials"
          hint="CSV format: email,username,display_name,password"
        >
          <div class="flex gap-2 items-center">
            <UFileUpload
              v-model="uploadFile"
              accept=".csv,text/csv,text/plain"
              class="flex-1"
              label="Drop a CSV file or click to browse"
            />
            <UButton
              :loading="uploading"
              :disabled="!uploadFile"
              @click="uploadCsv"
            >
              Upload
            </UButton>
          </div>
        </UFormField>

        <UButton
          icon="i-lucide-download"
          variant="soft"
          color="neutral"
          :to="`/api/senders/${id}/export`"
          target="_blank"
          class="self-start"
        >
          Export CSV
        </UButton>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <span class="font-medium">SMTP Configuration</span>
      </template>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <UFormField
          label="Host"
          class="sm:col-span-2"
        >
          <UInput
            v-model="smtpForm.host"
            class="w-full"
            placeholder="smtp.gmail.com"
          />
        </UFormField>
        <UFormField label="Port">
          <UInput
            v-model.number="smtpForm.port"
            type="number"
            class="w-full"
          />
        </UFormField>
        <UFormField label="Secure (implicit TLS)" hint="on for port 465, off for 587/STARTTLS">
          <USwitch v-model="smtpForm.secure" />
        </UFormField>
      </div>
      <template #footer>
        <UButton
          :loading="savingSmtp"
          @click="saveSmtp"
        >
          Save SMTP settings
        </UButton>
      </template>
    </UCard>

    <UCard>
      <template #header>
        <div class="flex items-center justify-between">
          <span class="font-medium">Credentials</span>
          <UButton
            size="xs"
            variant="soft"
            color="warning"
            :loading="unbanningAll"
            @click="unbanAll"
          >
            Unban all
          </UButton>
        </div>
      </template>

      <UTable
        :data="data.credentials"
        :columns="columns"
        :loading="pending"
      >
        <template #banned-cell="{ row }">
          <UTooltip
            v-if="row.original.banned"
            :text="row.original.bannedError || row.original.bannedReason || 'Banned'"
          >
            <UBadge
              color="error"
              variant="subtle"
            >
              Banned
            </UBadge>
          </UTooltip>
          <UTooltip
            v-else-if="isCoolingDown(row.original)"
            :text="row.original.cooldownReason || 'Cooling down'"
          >
            <UBadge
              color="warning"
              variant="subtle"
            >
              Cooling down ({{ cooldownRemaining(row.original) }})
            </UBadge>
          </UTooltip>
          <UBadge
            v-else
            color="success"
            variant="subtle"
          >
            Active
          </UBadge>
        </template>
        <template #actions-cell="{ row }">
          <div class="flex justify-end gap-1">
            <UButton
              v-if="row.original.banned"
              size="xs"
              variant="soft"
              color="warning"
              @click="unban(row.original)"
            >
              Unban
            </UButton>
            <UButton
              v-else-if="row.original.cooldownReason"
              size="xs"
              variant="soft"
              color="warning"
              @click="unban(row.original)"
            >
              Clear cooldown
            </UButton>
            <UButton
              icon="i-lucide-trash-2"
              variant="ghost"
              color="error"
              size="xs"
              @click="deleteTarget = row.original"
            />
          </div>
        </template>
      </UTable>

      <div class="flex justify-center mt-4">
        <UPagination
          v-model:page="page"
          :total="data.total"
          :items-per-page="pageSize"
          :sibling-count="1"
        />
      </div>
    </UCard>

    <UModal
      :open="!!deleteTarget"
      title="Remove credential?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>Remove "<strong>{{ deleteTarget?.email }}</strong>" from this sender list?</p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="deleteTarget = null"
          >
            Cancel
          </UButton>
          <UButton
            color="error"
            @click="confirmDelete"
          >
            Remove
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
