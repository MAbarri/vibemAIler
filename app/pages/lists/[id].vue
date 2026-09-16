<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

const route = useRoute()
const id = computed(() => Number(route.params.id))
const toast = useToast()

interface RecipientRow {
  id: number
  email: string
  opened: boolean
  openedAt: string | null
  openCount: number
  clicked: boolean
  clickedAt: string | null
  clickCount: number
  unsubscribed: boolean
  unsubscribedAt: string | null
}

const page = ref(1)
const pageSize = 50

const { data, refresh, pending } = await useFetch<{
  id: number
  name: string
  total: number
  page: number
  pageSize: number
  recipients: RecipientRow[]
}>(() => `/api/lists/${id.value}`, {
  query: computed(() => ({ page: page.value, pageSize }))
})

const nameEdit = ref('')
watchEffect(() => { if (data.value) nameEdit.value = data.value.name })

async function saveName() {
  if (!nameEdit.value.trim() || nameEdit.value === data.value?.name) return
  try {
    await $fetch(`/api/lists/${id.value}`, { method: 'PATCH', body: { name: nameEdit.value } })
    toast.add({ title: 'Renamed', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Rename failed', description: err?.data?.statusMessage, color: 'error' })
  }
}

const uploadFile = ref<File | null>(null)
const uploading = ref(false)
async function uploadCsv() {
  if (!uploadFile.value) return
  uploading.value = true
  try {
    const content = await uploadFile.value.text()
    const res = await $fetch<{ inserted: number, alreadyUnsubscribed: number }>(`/api/lists/${id.value}/upload`, { method: 'POST', body: { content } })
    toast.add({
      title: `Added ${res.inserted} recipients`,
      description: res.alreadyUnsubscribed ? `${res.alreadyUnsubscribed} were already unsubscribed and flagged accordingly` : undefined,
      color: 'success'
    })
    uploadFile.value = null
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Upload failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    uploading.value = false
  }
}

const deleteRecipientTarget = ref<RecipientRow | null>(null)
async function confirmDeleteRecipient() {
  if (!deleteRecipientTarget.value) return
  try {
    await $fetch(`/api/lists/${id.value}/recipients/${deleteRecipientTarget.value.id}`, { method: 'DELETE' })
    await refresh()
  } finally {
    deleteRecipientTarget.value = null
  }
}

const columns: TableColumn<RecipientRow>[] = [
  { accessorKey: 'email', header: 'Email' },
  { id: 'engagement', header: 'Engagement' },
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
        to="/lists"
      />
      <h1 class="text-2xl font-semibold">
        {{ data.name }}
      </h1>
      <UBadge
        color="neutral"
        variant="subtle"
      >
        {{ data.total }} recipients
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
          label="Upload more recipients"
          hint="CSV or plain text, one email per line"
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
          :to="`/api/lists/${id}/export`"
          target="_blank"
          class="self-start"
        >
          Export CSV
        </UButton>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <span class="font-medium">Recipients</span>
      </template>

      <UTable
        :data="data.recipients"
        :columns="columns"
        :loading="pending"
      >
        <template #engagement-cell="{ row }">
          <div class="flex gap-1.5">
            <UBadge
              v-if="row.original.opened"
              color="info"
              variant="subtle"
              size="sm"
              :title="row.original.openedAt ? `First opened ${new Date(row.original.openedAt).toLocaleString()} — ${row.original.openCount}x` : undefined"
            >
              👁 opened
            </UBadge>
            <UBadge
              v-if="row.original.clicked"
              color="success"
              variant="subtle"
              size="sm"
              :title="row.original.clickedAt ? `First clicked ${new Date(row.original.clickedAt).toLocaleString()} — ${row.original.clickCount}x` : undefined"
            >
              🔗 clicked
            </UBadge>
            <UBadge
              v-if="row.original.unsubscribed"
              color="error"
              variant="subtle"
              size="sm"
              :title="row.original.unsubscribedAt ? `Unsubscribed ${new Date(row.original.unsubscribedAt).toLocaleString()}` : undefined"
            >
              🚫 unsubscribed
            </UBadge>
            <span
              v-if="!row.original.opened && !row.original.clicked && !row.original.unsubscribed"
              class="text-xs text-muted"
            >
              —
            </span>
          </div>
        </template>
        <template #actions-cell="{ row }">
          <div class="flex justify-end">
            <UButton
              icon="i-lucide-trash-2"
              variant="ghost"
              color="error"
              size="xs"
              @click="deleteRecipientTarget = row.original"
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
      :open="!!deleteRecipientTarget"
      title="Remove recipient?"
      @update:open="(v) => { if (!v) deleteRecipientTarget = null }"
    >
      <template #body>
        <p>Remove "<strong>{{ deleteRecipientTarget?.email }}</strong>" from this list?</p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="deleteRecipientTarget = null"
          >
            Cancel
          </UButton>
          <UButton
            color="error"
            @click="confirmDeleteRecipient"
          >
            Remove
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
