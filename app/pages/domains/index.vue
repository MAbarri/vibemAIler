<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface DomainRow {
  id: number
  name: string
  provider: string
  description: string | null
  moveStatus: string
  dnsRecordCount: number
  createdAt: string
  updatedAt: string
}

const { data: domains, refresh } = await useFetch<DomainRow[]>('/api/domains')
const toast = useToast()

const providerOptions = [
  { label: 'Namecheap', value: 'namecheap' },
  { label: 'Other / manual', value: 'other' }
]

const moveStatusColor: Record<string, string> = {
  not_started: 'neutral',
  pending: 'warning',
  active: 'success',
  error: 'error'
}

const createOpen = ref(false)
const form = reactive({ name: '', provider: 'namecheap', description: '' })
const creating = ref(false)

function openCreate() {
  form.name = ''
  form.provider = 'namecheap'
  form.description = ''
  createOpen.value = true
}

async function createDomain() {
  if (!form.name.trim()) return
  creating.value = true
  try {
    const res = await $fetch<{ id: number }>('/api/domains', {
      method: 'POST',
      body: { name: form.name, provider: form.provider, description: form.description }
    })
    toast.add({ title: 'Domain added', color: 'success' })
    createOpen.value = false
    await navigateTo(`/domains/${res.id}`)
  } catch (err: any) {
    toast.add({ title: 'Failed to add domain', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    creating.value = false
  }
}

const deleteTarget = ref<DomainRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/domains/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Domain deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

const columns: TableColumn<DomainRow>[] = [
  { accessorKey: 'name', header: 'Domain' },
  { accessorKey: 'provider', header: 'Provider' },
  { id: 'moveStatus', header: 'Cloudflare' },
  { accessorKey: 'dnsRecordCount', header: 'DNS records' },
  { accessorKey: 'updatedAt', header: 'Updated' },
  { id: 'actions', header: '' }
]
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        Domains
      </h1>
      <UButton
        icon="i-lucide-plus"
        @click="openCreate"
      >
        New domain
      </UButton>
    </div>

    <UTable
      :data="domains || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #name-cell="{ row }">
        <NuxtLink
          :to="`/domains/${row.original.id}`"
          class="font-medium text-primary hover:underline"
        >
          {{ row.original.name }}
        </NuxtLink>
      </template>
      <template #provider-cell="{ row }">
        <span class="text-sm text-muted capitalize">{{ row.original.provider }}</span>
      </template>
      <template #moveStatus-cell="{ row }">
        <UBadge
          :color="(moveStatusColor[row.original.moveStatus] as any) || 'neutral'"
          variant="subtle"
          size="sm"
        >
          {{ row.original.moveStatus.replace('_', ' ') }}
        </UBadge>
      </template>
      <template #updatedAt-cell="{ row }">
        <span class="text-muted text-sm">{{ new Date(row.original.updatedAt).toLocaleString() }}</span>
      </template>
      <template #actions-cell="{ row }">
        <div class="flex justify-end gap-1">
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
          No domains yet. Add one to manage its DNS and move it to Cloudflare.
        </div>
      </template>
    </UTable>

    <UModal
      v-model:open="createOpen"
      title="New domain"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <UFormField label="Domain name">
            <UInput
              v-model="form.name"
              class="w-full"
              placeholder="example.com"
              autofocus
            />
          </UFormField>
          <UFormField label="Provider">
            <USelectMenu
              v-model="form.provider"
              :items="providerOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Description"
            hint="optional"
          >
            <UInput
              v-model="form.description"
              class="w-full"
              placeholder="e.g. Cold outreach domain #1"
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
            :disabled="!form.name.trim()"
            @click="createDomain"
          >
            Save
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deleteTarget"
      title="Delete domain?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>
          This will permanently delete "<strong>{{ deleteTarget?.name }}</strong>" and all its
          tracked DNS records from this app (it will NOT delete the zone or records on Cloudflare
          itself). This cannot be undone.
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
