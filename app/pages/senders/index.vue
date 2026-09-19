<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface SenderListRow {
  id: number
  name: string
  count: number
  bannedCount: number
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  createdAt: string
  updatedAt: string
}

const { data: senderLists, refresh } = await useFetch<SenderListRow[]>('/api/senders')
const toast = useToast()

const createOpen = ref(false)
const newName = ref('')
const newContent = ref('')
const creating = ref(false)

async function createSenderList() {
  if (!newName.value.trim()) return
  creating.value = true
  try {
    await $fetch('/api/senders', { method: 'POST', body: { name: newName.value, content: newContent.value } })
    toast.add({ title: 'Sender list created', color: 'success' })
    createOpen.value = false
    newName.value = ''
    newContent.value = ''
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to create sender list', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    creating.value = false
  }
}

const deleteTarget = ref<SenderListRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/senders/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Sender list deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

const unbanningId = ref<number | null>(null)
async function unbanAll(row: SenderListRow) {
  unbanningId.value = row.id
  try {
    const res = await $fetch<{ count: number }>(`/api/senders/${row.id}/unban-all`, { method: 'POST' })
    toast.add({ title: `Unbanned ${res.count} credential${res.count === 1 ? '' : 's'}`, color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Unban all failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    unbanningId.value = null
  }
}

const columns: TableColumn<SenderListRow>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'count', header: 'Credentials' },
  { accessorKey: 'bannedCount', header: 'Banned' },
  { id: 'smtp', header: 'SMTP' },
  { accessorKey: 'updatedAt', header: 'Updated' },
  { id: 'actions', header: '' }
]
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        Senders
      </h1>
      <UButton
        icon="i-lucide-plus"
        @click="createOpen = true"
      >
        New sender list
      </UButton>
    </div>

    <UTable
      :data="senderLists || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #name-cell="{ row }">
        <NuxtLink
          :to="`/senders/${row.original.id}`"
          class="font-medium text-primary hover:underline"
        >
          {{ row.original.name }}
        </NuxtLink>
      </template>
      <template #bannedCount-cell="{ row }">
        <UBadge
          v-if="row.original.bannedCount > 0"
          color="error"
          variant="subtle"
        >
          {{ row.original.bannedCount }}
        </UBadge>
        <span v-else class="text-muted">0</span>
      </template>
      <template #smtp-cell="{ row }">
        <span class="text-muted text-sm font-mono">
          {{ row.original.smtpHost }}:{{ row.original.smtpPort }} {{ row.original.smtpSecure ? '(TLS)' : '' }}
        </span>
      </template>
      <template #updatedAt-cell="{ row }">
        <span class="text-muted text-sm">{{ new Date(row.original.updatedAt).toLocaleString() }}</span>
      </template>
      <template #actions-cell="{ row }">
        <div class="flex justify-end gap-1">
          <UButton
            v-if="row.original.bannedCount > 0"
            size="xs"
            variant="soft"
            color="warning"
            :loading="unbanningId === row.original.id"
            @click="unbanAll(row.original)"
          >
            Unban all
          </UButton>
          <UButton
            icon="i-lucide-download"
            variant="ghost"
            color="neutral"
            size="xs"
            :to="`/api/senders/${row.original.id}/export`"
            target="_blank"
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
          No sender lists yet. Create one to get started.
        </div>
      </template>
    </UTable>

    <UModal
      v-model:open="createOpen"
      title="New sender list"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <UFormField label="Name">
            <UInput
              v-model="newName"
              class="w-full"
              placeholder="e.g. Batch 1 mailboxes"
            />
          </UFormField>
          <UFormField
            label="Credentials (optional)"
            hint="Format: email,username,display_name,password — one per line"
          >
            <UTextarea
              v-model="newContent"
              class="w-full font-mono"
              :rows="8"
              placeholder="jane@example.com,jane@example.com,Jane Doe,app-password"
            />
          </UFormField>
        </div>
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
            @click="createSenderList"
          >
            Create
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deleteTarget"
      title="Delete sender list?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>
          This will permanently delete "<strong>{{ deleteTarget?.name }}</strong>" and its
          {{ deleteTarget?.count }} credentials. This cannot be undone.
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
