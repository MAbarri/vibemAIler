<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface LinkDomainRow {
  id: number
  domain: string
  label: string | null
  createdAt: string
  updatedAt: string
}

const { data: domains, refresh } = await useFetch<LinkDomainRow[]>('/api/link-domains')
const toast = useToast()

const modalOpen = ref(false)
const editing = ref<LinkDomainRow | null>(null)
const form = reactive({ domain: '', label: '' })
const saving = ref(false)

function openCreate() {
  editing.value = null
  form.domain = ''
  form.label = ''
  modalOpen.value = true
}

function openEdit(domain: LinkDomainRow) {
  editing.value = domain
  form.domain = domain.domain
  form.label = domain.label || ''
  modalOpen.value = true
}

async function save() {
  if (!form.domain.trim()) return
  saving.value = true
  try {
    if (editing.value) {
      await $fetch(`/api/link-domains/${editing.value.id}`, { method: 'PATCH', body: { domain: form.domain, label: form.label } })
      toast.add({ title: 'Domain updated', color: 'success' })
    } else {
      await $fetch('/api/link-domains', { method: 'POST', body: { domain: form.domain, label: form.label } })
      toast.add({ title: 'Domain added', color: 'success' })
    }
    modalOpen.value = false
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    saving.value = false
  }
}

const deleteTarget = ref<LinkDomainRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/link-domains/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Domain deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

// ---------- Verify (test the domain is actually bound to Sink + token works) ----------

interface VerifyResult { ok: boolean, message: string }
const verifyResults = reactive<Record<number, VerifyResult>>({})
const verifying = reactive<Record<number, boolean>>({})

async function verifyDomain(id: number) {
  verifying[id] = true
  try {
    const result = await $fetch<VerifyResult>(`/api/link-domains/${id}/verify`, { method: 'POST' })
    verifyResults[id] = result
  } catch (err: any) {
    verifyResults[id] = { ok: false, message: err?.data?.statusMessage || 'Verification failed' }
  } finally {
    verifying[id] = false
  }
}

const columns: TableColumn<LinkDomainRow>[] = [
  { accessorKey: 'domain', header: 'Domain' },
  { accessorKey: 'label', header: 'Label' },
  { id: 'status', header: 'Status' },
  { accessorKey: 'updatedAt', header: 'Updated' },
  { id: 'actions', header: '' }
]
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        Link Domains
      </h1>
      <UButton
        icon="i-lucide-plus"
        @click="openCreate"
      >
        New domain
      </UButton>
    </div>

    <p class="text-muted text-sm">
      Domains you've already bound to your Sink link-shortener deployment on Cloudflare (any
      number of custom domains can point at the same Sink Worker — Sink itself doesn't need to
      know about them). Pick one of these per campaign as the "root domain" for its generated
      offer link — the same short link works under any of them.
    </p>

    <UTable
      :data="domains || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #domain-cell="{ row }">
        <button
          class="font-medium text-primary hover:underline font-mono text-sm"
          @click="openEdit(row.original)"
        >
          {{ row.original.domain }}
        </button>
      </template>
      <template #label-cell="{ row }">
        <span class="text-sm text-muted">{{ row.original.label || '—' }}</span>
      </template>
      <template #status-cell="{ row }">
        <span
          v-if="verifying[row.original.id]"
          class="text-xs text-muted"
        >
          Verifying...
        </span>
        <UBadge
          v-else-if="verifyResults[row.original.id]"
          :color="verifyResults[row.original.id]!.ok ? 'success' : 'error'"
          variant="subtle"
          size="sm"
          :title="verifyResults[row.original.id]!.message"
        >
          {{ verifyResults[row.original.id]!.ok ? 'OK' : 'Failed' }}
        </UBadge>
        <span
          v-else
          class="text-xs text-muted"
        >
          Not verified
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
            :loading="verifying[row.original.id]"
            @click="verifyDomain(row.original.id)"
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
          No link domains yet. Add one of your Sink-bound Cloudflare domains to use it in a campaign.
        </div>
      </template>
    </UTable>

    <UModal
      v-model:open="modalOpen"
      :title="editing ? 'Edit domain' : 'New domain'"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <UFormField
            label="Domain"
            hint="Must already be bound to your Sink Worker in Cloudflare"
          >
            <UInput
              v-model="form.domain"
              class="w-full font-mono"
              placeholder="promo.example.com"
            />
          </UFormField>
          <UFormField
            label="Label"
            hint="optional"
          >
            <UInput
              v-model="form.label"
              class="w-full"
              placeholder="e.g. Primary promo domain"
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
      title="Delete domain?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>
          This will remove "<strong>{{ deleteTarget?.domain }}</strong>" from the list of
          selectable link domains. It does NOT unbind the domain from Sink or Cloudflare itself.
          Any campaign currently using it for its offer link will need a different domain picked.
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
