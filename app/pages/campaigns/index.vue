<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface CampaignRow {
  id: number
  name: string
  status: string
  total: number
  sentCount: number
  failedCount: number
  skippedCount: number
  list: { id: number, name: string } | null
  senderList: { id: number, name: string } | null
  updatedAt: string
}

const { data: campaigns, refresh } = await useFetch<CampaignRow[]>('/api/campaigns')
const toast = useToast()

const createOpen = ref(false)
const newName = ref('')
const creating = ref(false)

async function createCampaign() {
  if (!newName.value.trim()) return
  creating.value = true
  try {
    const res = await $fetch<{ id: number }>('/api/campaigns', { method: 'POST', body: { name: newName.value } })
    createOpen.value = false
    newName.value = ''
    await navigateTo(`/campaigns/${res.id}`)
  } catch (err: any) {
    toast.add({ title: 'Failed to create campaign', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    creating.value = false
  }
}

const deleteTarget = ref<CampaignRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/campaigns/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Campaign deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

const duplicatingId = ref<number | null>(null)
async function duplicateCampaign(row: CampaignRow) {
  duplicatingId.value = row.id
  try {
    const res = await $fetch<{ id: number }>(`/api/campaigns/${row.id}/duplicate`, { method: 'POST' })
    toast.add({ title: 'Campaign duplicated', color: 'success' })
    await navigateTo(`/campaigns/${res.id}`)
  } catch (err: any) {
    toast.add({ title: 'Failed to duplicate', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    duplicatingId.value = null
  }
}

const statusColor: Record<string, string> = {
  draft: 'neutral',
  running: 'success',
  paused: 'warning',
  done: 'info',
  cancelled: 'neutral',
  error: 'error'
}

const columns: TableColumn<CampaignRow>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'status', header: 'Status' },
  { accessorKey: 'progress', header: 'Progress' },
  { accessorKey: 'list', header: 'List' },
  { accessorKey: 'senderList', header: 'Senders' },
  { accessorKey: 'updatedAt', header: 'Updated' },
  { id: 'actions', header: '' }
]

// Auto-refresh the list every few seconds so running campaigns' progress stays live.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { timer = setInterval(() => refresh(), 4000) })
onUnmounted(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        Campaigns
      </h1>
      <UButton
        icon="i-lucide-plus"
        @click="createOpen = true"
      >
        New campaign
      </UButton>
    </div>

    <UTable
      :data="campaigns || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #name-cell="{ row }">
        <NuxtLink
          :to="`/campaigns/${row.original.id}`"
          class="font-medium text-primary hover:underline"
        >
          {{ row.original.name }}
        </NuxtLink>
      </template>
      <template #status-cell="{ row }">
        <UBadge
          :color="(statusColor[row.original.status] as any) || 'neutral'"
          variant="subtle"
        >
          {{ row.original.status }}
        </UBadge>
      </template>
      <template #progress-cell="{ row }">
        <span class="text-sm">
          {{ row.original.sentCount }}/{{ row.original.total }} sent
          <span
            v-if="row.original.failedCount"
            class="text-error"
          > · {{ row.original.failedCount }} failed</span>
        </span>
      </template>
      <template #list-cell="{ row }">
        <span class="text-sm">{{ row.original.list?.name || '—' }}</span>
      </template>
      <template #senderList-cell="{ row }">
        <span class="text-sm">{{ row.original.senderList?.name || '—' }}</span>
      </template>
      <template #updatedAt-cell="{ row }">
        <span class="text-muted text-sm">{{ new Date(row.original.updatedAt).toLocaleString() }}</span>
      </template>
      <template #actions-cell="{ row }">
        <div class="flex justify-end gap-1">
          <UButton
            icon="i-lucide-copy"
            variant="ghost"
            color="neutral"
            size="xs"
            :loading="duplicatingId === row.original.id"
            @click="duplicateCampaign(row.original)"
          />
          <UButton
            icon="i-lucide-trash-2"
            variant="ghost"
            color="error"
            size="xs"
            :disabled="['running', 'paused'].includes(row.original.status)"
            @click="deleteTarget = row.original"
          />
        </div>
      </template>
      <template #empty>
        <div class="text-center py-8 text-muted">
          No campaigns yet. Create one to get started.
        </div>
      </template>
    </UTable>

    <UModal
      v-model:open="createOpen"
      title="New campaign"
    >
      <template #body>
        <UFormField label="Name">
          <UInput
            v-model="newName"
            class="w-full"
            placeholder="e.g. Spring outreach batch 1"
            @keyup.enter="createCampaign"
          />
        </UFormField>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="createOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            :loading="creating"
            @click="createCampaign"
          >
            Create &amp; edit
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deleteTarget"
      title="Delete campaign?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>Permanently delete "<strong>{{ deleteTarget?.name }}</strong>" and all its logs? This cannot be undone.</p>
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
