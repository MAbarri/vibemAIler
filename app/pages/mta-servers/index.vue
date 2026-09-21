<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface MtaServerRow {
  id: number
  name: string
  host: string
  sshPort: number
  sshUser: string
  pmtaHttpPort: number
  status: string
  createdAt: string
  updatedAt: string
}

const { data: servers, refresh } = await useFetch<MtaServerRow[]>('/api/mta-servers')
const toast = useToast()

const modalOpen = ref(false)
const saving = ref(false)
const form = reactive({
  name: '',
  host: '',
  sshPort: 22,
  sshUser: 'root',
  sshPassword: '',
  pmtaHttpPort: 8080
})

function openCreate() {
  form.name = ''
  form.host = ''
  form.sshPort = 22
  form.sshUser = 'root'
  form.sshPassword = ''
  form.pmtaHttpPort = 8080
  modalOpen.value = true
}

async function save() {
  if (!form.name.trim() || !form.host.trim() || !form.sshPassword.trim()) return
  saving.value = true
  try {
    await $fetch('/api/mta-servers', { method: 'POST', body: form })
    toast.add({ title: 'Server added', color: 'success' })
    modalOpen.value = false
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    saving.value = false
  }
}

const deleteTarget = ref<MtaServerRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/mta-servers/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Server deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

const statusColor: Record<string, 'neutral' | 'info' | 'success' | 'error'> = {
  pending: 'neutral',
  installing: 'info',
  installed: 'success',
  failed: 'error'
}

const columns: TableColumn<MtaServerRow>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'host', header: 'Host' },
  { id: 'status', header: 'Status' },
  { accessorKey: 'updatedAt', header: 'Updated' },
  { id: 'actions', header: '' }
]
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        MTA Servers
      </h1>
      <UButton
        icon="i-lucide-plus"
        @click="openCreate"
      >
        Add server
      </UButton>
    </div>

    <p class="text-muted text-sm">
      Connects to a VPS you already own over SSH and installs PowerMTA on it. Once installed,
      PMTA's web monitor is embedded directly on the server's page.
    </p>

    <UTable
      :data="servers || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #name-cell="{ row }">
        <NuxtLink
          :to="`/mta-servers/${row.original.id}`"
          class="font-medium text-primary hover:underline"
        >
          {{ row.original.name }}
        </NuxtLink>
      </template>
      <template #host-cell="{ row }">
        <span class="text-sm font-mono text-muted">{{ row.original.host }}:{{ row.original.sshPort }}</span>
      </template>
      <template #status-cell="{ row }">
        <UBadge
          :color="statusColor[row.original.status] || 'neutral'"
          variant="subtle"
          size="sm"
        >
          {{ row.original.status }}
        </UBadge>
      </template>
      <template #updatedAt-cell="{ row }">
        <span class="text-muted text-sm">{{ new Date(row.original.updatedAt).toLocaleString() }}</span>
      </template>
      <template #actions-cell="{ row }">
        <div class="flex justify-end gap-1">
          <UButton
            :to="`/mta-servers/${row.original.id}`"
            icon="i-lucide-arrow-right"
            variant="ghost"
            color="neutral"
            size="xs"
          />
          <UButton
            icon="i-lucide-trash-2"
            variant="ghost"
            color="error"
            size="xs"
            @click="deleteTarget = row.original"
          />
        </div>
      </template>
      <template #empty>
        <div class="text-center py-8 text-muted">
          No MTA servers yet. Add one to install PowerMTA on it.
        </div>
      </template>
    </UTable>

    <UModal
      v-model:open="modalOpen"
      title="Add MTA server"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <UFormField label="Name">
            <UInput
              v-model="form.name"
              class="w-full"
              placeholder="e.g. mail-01"
            />
          </UFormField>
          <div class="grid grid-cols-3 gap-4">
            <UFormField
              label="Host / IP"
              class="col-span-2"
            >
              <UInput
                v-model="form.host"
                class="w-full font-mono"
                placeholder="203.0.113.10"
              />
            </UFormField>
            <UFormField label="SSH port">
              <UInput
                v-model.number="form.sshPort"
                type="number"
                class="w-full"
              />
            </UFormField>
          </div>
          <div class="grid grid-cols-2 gap-4">
            <UFormField label="SSH user">
              <UInput
                v-model="form.sshUser"
                class="w-full font-mono"
              />
            </UFormField>
            <UFormField label="SSH password">
              <UInput
                v-model="form.sshPassword"
                type="password"
                class="w-full"
              />
            </UFormField>
          </div>
          <UFormField
            label="PMTA monitor port"
            hint="PMTA's built-in web UI port (http-mgmt-port) — embedded via iframe once installed"
          >
            <UInput
              v-model.number="form.pmtaHttpPort"
              type="number"
              class="w-full"
            />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="modalOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            :loading="saving"
            @click="save"
          >
            Add server
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deleteTarget"
      title="Delete server?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>
          This will remove "<strong>{{ deleteTarget?.name }}</strong>" from this app. It does NOT
          uninstall PMTA from the VPS itself — it just forgets about it here. This cannot be undone.
        </p>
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
            Delete
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
