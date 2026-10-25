<script setup lang="ts">
import { h, resolveComponent } from 'vue'
import { z } from 'zod'
import type { TableColumn, FormSubmitEvent } from '@nuxt/ui'

interface RecipientList {
  id: number
  name: string
  createdAt: string
  _count: { recipients: number }
}

const UButton = resolveComponent('UButton')

const toast = useToast()
const { data: lists, refresh, pending } = await useFetch<RecipientList[]>('/api/recipient-lists')

const columns: TableColumn<RecipientList>[] = [
  { accessorKey: 'name', header: 'Name' },
  { id: 'count', header: 'Recipients', cell: ({ row }) => row.original._count.recipients },
  { accessorKey: 'createdAt', header: 'Created', cell: ({ row }) => formatDateTime(row.original.createdAt) },
  {
    id: 'actions',
    header: '',
    meta: { class: { td: 'text-right' } },
    cell: ({ row }) =>
      h('div', { class: 'flex gap-2 justify-end' }, [
        h(UButton, {
          label: 'Upload more',
          size: 'xs',
          color: 'neutral',
          variant: 'outline',
          onClick: () => openUpload(row.original.id),
        }),
        h(UButton, {
          icon: 'i-lucide-trash-2',
          size: 'xs',
          color: 'error',
          variant: 'ghost',
          onClick: () => removeList(row.original.id),
        }),
      ]),
  },
]

// --- New list modal ---
const addOpen = ref(false)
const adding = ref(false)

const schema = z.object({ name: z.string().min(1, 'Required') })
type Schema = z.output<typeof schema>
const state = reactive<Partial<Schema>>({ name: '' })
const csvText = ref('')

async function onSubmit(event: FormSubmitEvent<Schema>) {
  adding.value = true
  try {
    const res = await $fetch<{ imported: number }>('/api/recipient-lists', {
      method: 'POST',
      body: { name: event.data.name, csv: csvText.value },
    })
    toast.add({ title: `List created (${res.imported} recipients imported)`, color: 'success' })
    addOpen.value = false
    state.name = ''
    csvText.value = ''
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to create list', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    adding.value = false
  }
}

async function removeList(id: number) {
  try {
    await $fetch(`/api/recipient-lists/${id}`, { method: 'DELETE' })
    toast.add({ title: 'List deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  }
}

// --- Upload-more modal ---
const uploadOpen = ref(false)
const uploading = ref(false)
const uploadListId = ref<number | null>(null)
const uploadCsv = ref('')

function openUpload(id: number) {
  uploadListId.value = id
  uploadCsv.value = ''
  uploadOpen.value = true
}

async function onUpload() {
  if (!uploadListId.value) return
  uploading.value = true
  try {
    const res = await $fetch<{ imported: number }>(`/api/recipient-lists/${uploadListId.value}/upload`, {
      method: 'POST',
      body: { csv: uploadCsv.value },
    })
    toast.add({ title: `Imported ${res.imported} recipients`, color: 'success' })
    uploadOpen.value = false
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Upload failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    uploading.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="recipient-lists">
    <template #header>
      <UDashboardNavbar title="Recipient Lists">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton icon="i-lucide-plus" label="New list" @click="addOpen = true" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Lists</h3>
        </template>
        <UTable :data="lists ?? []" :columns="columns" :loading="pending" class="flex-1" />
        <p v-if="!lists?.length" class="text-sm text-muted mt-2">
          No recipient lists yet. Create one to attach to a campaign - these are real, configurable recipient lists
          (email + optional first name), separate from the engagement-proxy tiering.
        </p>
      </UCard>

      <UModal v-model:open="addOpen" title="New recipient list" :ui="{ content: 'max-w-xl' }">
        <template #body>
          <UForm :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
            <UFormField label="Name" name="name" required>
              <UInput v-model="state.name" class="w-full" />
            </UFormField>
            <UFormField label="Recipients (optional)" description="One per line: email,first_name (first name optional)">
              <UTextarea v-model="csvText" :rows="8" placeholder="user@example.com,Alice" class="w-full font-mono text-sm" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="addOpen = false" />
              <UButton type="submit" label="Create list" :loading="adding" />
            </div>
          </UForm>
        </template>
      </UModal>

      <UModal v-model:open="uploadOpen" title="Upload more recipients" description="One per line: email,first_name (first name optional)">
        <template #body>
          <UTextarea v-model="uploadCsv" :rows="10" placeholder="user@example.com,Alice" class="w-full font-mono text-sm" />
          <div class="flex justify-end gap-2 mt-4">
            <UButton color="neutral" variant="outline" label="Cancel" @click="uploadOpen = false" />
            <UButton label="Upload" :loading="uploading" @click="onUpload" />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
