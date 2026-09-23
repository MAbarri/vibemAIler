<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface ListRow {
  id: number
  name: string
  count: number
  unsubscribedCount: number
  openedCount: number
  clickedCount: number
  createdAt: string
  updatedAt: string
}

const { data: lists, refresh } = await useFetch<ListRow[]>('/api/lists')
const toast = useToast()

const createOpen = ref(false)
const newName = ref('')
const newContent = ref('')
const creating = ref(false)

async function createList() {
  if (!newName.value.trim()) return
  creating.value = true
  try {
    await $fetch('/api/lists', { method: 'POST', body: { name: newName.value, content: newContent.value } })
    toast.add({ title: 'List created', color: 'success' })
    createOpen.value = false
    newName.value = ''
    newContent.value = ''
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to create list', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    creating.value = false
  }
}

const deleteTarget = ref<ListRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/lists/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'List deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

const columns: TableColumn<ListRow>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'count', header: 'All' },
  { id: 'unsubscribedCount', header: 'Unsubscribed' },
  { id: 'openedCount', header: 'Openers' },
  { id: 'clickedCount', header: 'Clickers' },
  { accessorKey: 'updatedAt', header: 'Updated' },
  { id: 'actions', header: '' }
]
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        Lists
      </h1>
      <UButton
        icon="i-lucide-plus"
        @click="createOpen = true"
      >
        New list
      </UButton>
    </div>

    <UTable
      :data="lists || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #name-cell="{ row }">
        <NuxtLink
          :to="`/lists/${row.original.id}`"
          class="font-medium text-primary hover:underline"
        >
          {{ row.original.name }}
        </NuxtLink>
      </template>
      <template #updatedAt-cell="{ row }">
        <span class="text-muted text-sm">{{ new Date(row.original.updatedAt).toLocaleString() }}</span>
      </template>
      <template #unsubscribedCount-cell="{ row }">
        <span
          v-if="row.original.unsubscribedCount > 0"
          class="text-sm text-error"
        >
          {{ row.original.unsubscribedCount }}
        </span>
        <span
          v-else
          class="text-sm text-muted"
        >
          0
        </span>
      </template>
      <template #openedCount-cell="{ row }">
        <span
          v-if="row.original.openedCount > 0"
          class="text-sm text-info"
        >
          {{ row.original.openedCount }}
        </span>
        <span
          v-else
          class="text-sm text-muted"
        >
          0
        </span>
      </template>
      <template #clickedCount-cell="{ row }">
        <span
          v-if="row.original.clickedCount > 0"
          class="text-sm text-success"
        >
          {{ row.original.clickedCount }}
        </span>
        <span
          v-else
          class="text-sm text-muted"
        >
          0
        </span>
      </template>
      <template #actions-cell="{ row }">
        <div class="flex justify-end gap-1">
          <UButton
            icon="i-lucide-download"
            variant="ghost"
            color="neutral"
            size="xs"
            :to="`/api/lists/${row.original.id}/export`"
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
          No lists yet. Create one to get started.
        </div>
      </template>
    </UTable>

    <UModal
      v-model:open="createOpen"
      title="New list"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <UFormField label="Name">
            <UInput
              v-model="newName"
              class="w-full"
              placeholder="e.g. Newsletter subscribers"
            />
          </UFormField>
          <UFormField label="Recipients (optional)" hint="One email per line, or CSV with an optional second name column">
            <UTextarea
              v-model="newContent"
              class="w-full"
              :rows="8"
              placeholder="jane@example.com&#10;john@example.com"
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
            @click="createList"
          >
            Create
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deleteTarget"
      title="Delete list?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>
          This will permanently delete "<strong>{{ deleteTarget?.name }}</strong>" and its
          {{ deleteTarget?.count }} recipients. This cannot be undone.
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
