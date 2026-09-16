<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface ProxyRow {
  id: number
  name: string
  url: string
  createdAt: string
  updatedAt: string
}

const { data: proxies, refresh } = await useFetch<ProxyRow[]>('/api/proxies')
const toast = useToast()

const modalOpen = ref(false)
const editing = ref<ProxyRow | null>(null)
const form = reactive({ name: '', url: '' })
const saving = ref(false)

function openCreate() {
  editing.value = null
  form.name = ''
  form.url = ''
  modalOpen.value = true
}

function openEdit(proxy: ProxyRow) {
  editing.value = proxy
  form.name = proxy.name
  form.url = proxy.url
  modalOpen.value = true
}

async function save() {
  if (!form.name.trim() || !form.url.trim()) return
  saving.value = true
  try {
    if (editing.value) {
      await $fetch(`/api/proxies/${editing.value.id}`, { method: 'PATCH', body: { name: form.name, url: form.url } })
      toast.add({ title: 'Proxy updated', color: 'success' })
    } else {
      await $fetch('/api/proxies', { method: 'POST', body: { name: form.name, url: form.url } })
      toast.add({ title: 'Proxy created', color: 'success' })
    }
    modalOpen.value = false
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    saving.value = false
  }
}

const deleteTarget = ref<ProxyRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/proxies/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Proxy deleted', color: 'success' })
    selectedIds.value.delete(deleteTarget.value.id)
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

// ---------- Selection + bulk actions ----------

const selectedIds = ref<Set<number>>(new Set())

const allSelected = computed(() => {
  const rows = proxies.value || []
  return rows.length > 0 && rows.every(p => selectedIds.value.has(p.id))
})

function toggleSelectAll(value: boolean | 'indeterminate') {
  const rows = proxies.value || []
  if (value === true) {
    selectedIds.value = new Set(rows.map(p => p.id))
  } else {
    selectedIds.value = new Set()
  }
}

function toggleSelect(id: number, value: boolean | 'indeterminate') {
  const next = new Set(selectedIds.value)
  if (value === true) next.add(id)
  else next.delete(id)
  selectedIds.value = next
}

const bulkDeleteOpen = ref(false)
const bulkDeleting = ref(false)
async function confirmBulkDelete() {
  bulkDeleting.value = true
  try {
    const ids = [...selectedIds.value]
    const results = await Promise.allSettled(ids.map(id => $fetch(`/api/proxies/${id}`, { method: 'DELETE' })))
    const failed = results.filter(r => r.status === 'rejected').length
    toast.add({
      title: `Deleted ${ids.length - failed} prox${ids.length - failed === 1 ? 'y' : 'ies'}`,
      description: failed ? `${failed} failed to delete` : undefined,
      color: failed ? 'warning' : 'success'
    })
    selectedIds.value = new Set()
    bulkDeleteOpen.value = false
    await refresh()
  } finally {
    bulkDeleting.value = false
  }
}

// ---------- Connectivity testing ----------

interface TestResult { ok: boolean, message: string, ms?: number }
const testResults = reactive<Record<number, TestResult>>({})
const testing = reactive<Record<number, boolean>>({})

async function testProxy(id: number) {
  testing[id] = true
  try {
    const result = await $fetch<TestResult>(`/api/proxies/${id}/test`, { method: 'POST' })
    testResults[id] = result
  } catch (err: any) {
    testResults[id] = { ok: false, message: err?.data?.statusMessage || 'Test failed' }
  } finally {
    testing[id] = false
  }
}

const testingSelected = ref(false)
async function testSelectedProxies() {
  testingSelected.value = true
  try {
    await Promise.allSettled([...selectedIds.value].map(id => testProxy(id)))
  } finally {
    testingSelected.value = false
  }
}

const columns: TableColumn<ProxyRow>[] = [
  { id: 'select', header: '' },
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'url', header: 'URL' },
  { id: 'status', header: 'Connectivity' },
  { accessorKey: 'updatedAt', header: 'Updated' },
  { id: 'actions', header: '' }
]
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        Proxies
      </h1>
      <UButton
        icon="i-lucide-plus"
        @click="openCreate"
      >
        New proxy
      </UButton>
    </div>

    <p class="text-muted text-sm">
      Proxies are selected per-campaign, and can be assigned to a campaign to rotate
      between after a configurable number of sends.
    </p>

    <div
      v-if="selectedIds.size > 0"
      class="flex items-center gap-2 rounded-lg border border-default bg-elevated/50 px-3 py-2"
    >
      <span class="text-sm text-muted">{{ selectedIds.size }} selected</span>
      <UButton
        size="xs"
        variant="soft"
        color="neutral"
        icon="i-lucide-zap"
        :loading="testingSelected"
        @click="testSelectedProxies"
      >
        Test connectivity
      </UButton>
      <UButton
        size="xs"
        variant="soft"
        color="error"
        icon="i-lucide-trash-2"
        @click="bulkDeleteOpen = true"
      >
        Delete selected
      </UButton>
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        class="ml-auto"
        @click="selectedIds = new Set()"
      >
        Clear selection
      </UButton>
    </div>

    <UTable
      :data="proxies || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #select-header>
        <UCheckbox
          :model-value="allSelected"
          @update:model-value="toggleSelectAll"
        />
      </template>
      <template #select-cell="{ row }">
        <UCheckbox
          :model-value="selectedIds.has(row.original.id)"
          @update:model-value="(v: boolean | 'indeterminate') => toggleSelect(row.original.id, v)"
        />
      </template>
      <template #name-cell="{ row }">
        <button
          class="font-medium text-primary hover:underline"
          @click="openEdit(row.original)"
        >
          {{ row.original.name }}
        </button>
      </template>
      <template #url-cell="{ row }">
        <span class="text-sm font-mono text-muted">{{ row.original.url }}</span>
      </template>
      <template #status-cell="{ row }">
        <span
          v-if="testing[row.original.id]"
          class="text-xs text-muted"
        >
          Testing...
        </span>
        <UBadge
          v-else-if="testResults[row.original.id]"
          :color="testResults[row.original.id]!.ok ? 'success' : 'error'"
          variant="subtle"
          size="sm"
          :title="testResults[row.original.id]!.message"
        >
          {{ testResults[row.original.id]!.ok ? `OK${testResults[row.original.id]!.ms ? ` (${testResults[row.original.id]!.ms}ms)` : ''}` : 'Failed' }}
        </UBadge>
        <span
          v-else
          class="text-xs text-muted"
        >
          Not tested
        </span>
      </template>
      <template #updatedAt-cell="{ row }">
        <span class="text-muted text-sm">{{ new Date(row.original.updatedAt).toLocaleString() }}</span>
      </template>
      <template #actions-cell="{ row }">
        <div class="flex justify-end gap-1">
          <UButton
            icon="i-lucide-zap"
            variant="ghost"
            color="neutral"
            size="xs"
            :loading="testing[row.original.id]"
            @click="testProxy(row.original.id)"
          />
          <UButton
            icon="i-lucide-pencil"
            variant="ghost"
            color="neutral"
            size="xs"
            @click="openEdit(row.original)"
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
          No proxies yet. Create one to use it in a campaign.
        </div>
      </template>
    </UTable>

    <UModal
      v-model:open="modalOpen"
      :title="editing ? 'Edit proxy' : 'New proxy'"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <UFormField label="Name">
            <UInput
              v-model="form.name"
              class="w-full"
              placeholder="e.g. Residential US #1"
            />
          </UFormField>
          <UFormField
            label="URL"
            hint="http://user:pass@host:port, or socks5://user:pass@host:port"
          >
            <UInput
              v-model="form.url"
              class="w-full font-mono"
              placeholder="http://user:pass@host:port"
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
            {{ editing ? 'Save' : 'Create' }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deleteTarget"
      title="Delete proxy?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>
          This will permanently delete "<strong>{{ deleteTarget?.name }}</strong>". Any campaigns
          referencing it will fall back to a direct connection for that slot. This cannot be undone.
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

    <UModal
      v-model:open="bulkDeleteOpen"
      title="Delete selected proxies?"
    >
      <template #body>
        <p>
          This will permanently delete <strong>{{ selectedIds.size }}</strong> prox{{ selectedIds.size === 1 ? 'y' : 'ies' }}.
          Any campaigns referencing them will fall back to a direct connection for that slot. This cannot be undone.
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="bulkDeleteOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            color="error"
            :loading="bulkDeleting"
            @click="confirmBulkDelete"
          >
            Delete
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
