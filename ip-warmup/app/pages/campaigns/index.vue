<script setup lang="ts">
import { h, resolveComponent } from 'vue'
import { z } from 'zod'
import type { TableColumn, FormSubmitEvent } from '@nuxt/ui'

interface Campaign {
  id: number
  name: string
  subject: string
  fromName: string
  fromEmail: string
  audienceTier: number
  status: 'draft' | 'active' | 'archived'
  _count: { sendEvents: number }
}

interface AudienceStats {
  total: number
  byTier: Array<{ tier: number; _count: number }>
  suppressed: number
}

const UButton = resolveComponent('UButton')
const UBadge = resolveComponent('UBadge')

const toast = useToast()

const { data: campaigns, refresh: refreshCampaigns, pending } = await useFetch<Campaign[]>('/api/campaigns')
const { data: audience, refresh: refreshAudience } = await useFetch<AudienceStats>('/api/audience/stats')

const statusColor: Record<string, 'neutral' | 'success' | 'warning'> = {
  draft: 'neutral',
  active: 'success',
  archived: 'warning',
}

const sendingId = ref<number | null>(null)
async function sendBatch(id: number) {
  sendingId.value = id
  try {
    const res = await $fetch<{ sent: number; skippedNoQuota: number; skippedNoAudience: boolean }>(
      `/api/campaigns/${id}/send-batch`,
      { method: 'POST' },
    )
    if (res.skippedNoAudience) {
      toast.add({ title: 'No audience imported yet', description: 'Import audience data below first.', color: 'warning' })
    } else {
      toast.add({
        title: `Sent ${res.sent} test emails`,
        description: res.skippedNoQuota > 0 ? `${res.skippedNoQuota} skipped - no remaining IP quota today` : undefined,
        color: 'success',
      })
    }
    await refreshCampaigns()
  } catch (err: any) {
    toast.add({ title: 'Send failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    sendingId.value = null
  }
}

const columns: TableColumn<Campaign>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'subject', header: 'Subject' },
  { accessorKey: 'fromEmail', header: 'From' },
  { accessorKey: 'audienceTier', header: 'Audience', cell: ({ row }) => `Tier <= ${row.original.audienceTier}` },
  {
    accessorKey: 'status',
    header: 'Status',
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: statusColor[row.original.status] }, () => row.original.status),
  },
  { id: 'sent', header: 'Sent', cell: ({ row }) => row.original._count.sendEvents },
  {
    id: 'actions',
    header: '',
    meta: { class: { td: 'text-right' } },
    cell: ({ row }) =>
      h(UButton, {
        label: 'Send test batch',
        size: 'xs',
        color: 'neutral',
        variant: 'outline',
        loading: sendingId.value === row.original.id,
        onClick: () => sendBatch(row.original.id),
      }),
  },
]

// --- New campaign modal ---
const addOpen = ref(false)
const adding = ref(false)

const schema = z.object({
  name: z.string().min(1, 'Required'),
  subject: z.string().min(1, 'Required'),
  fromName: z.string().min(1, 'Required'),
  fromEmail: z.string().email(),
  bodyHtml: z.string().min(1, 'Required'),
  audienceTier: z.coerce.number().int().min(1).max(3),
  listUnsubscribeMailto: z.string().optional(),
})
type Schema = z.output<typeof schema>

const state = reactive<Partial<Schema>>({
  name: '',
  subject: '',
  fromName: '',
  fromEmail: '',
  bodyHtml: '',
  audienceTier: 1,
  listUnsubscribeMailto: '',
})

async function onSubmit(event: FormSubmitEvent<Schema>) {
  adding.value = true
  try {
    await $fetch('/api/campaigns', { method: 'POST', body: event.data })
    toast.add({ title: 'Campaign created', color: 'success' })
    addOpen.value = false
    Object.assign(state, { name: '', subject: '', fromName: '', fromEmail: '', bodyHtml: '', audienceTier: 1, listUnsubscribeMailto: '' })
    await refreshCampaigns()
  } catch (err: any) {
    toast.add({ title: 'Failed to create campaign', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    adding.value = false
  }
}

// --- Import audience modal ---
const importOpen = ref(false)
const importing = ref(false)
const csvText = ref('')

async function onImport() {
  importing.value = true
  try {
    const res = await $fetch<{ imported: number }>('/api/audience/import', { method: 'POST', body: { csv: csvText.value } })
    toast.add({ title: `Imported ${res.imported} recipients`, color: 'success' })
    importOpen.value = false
    csvText.value = ''
    await refreshAudience()
  } catch (err: any) {
    toast.add({ title: 'Import failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    importing.value = false
  }
}

function tierCount(tier: number) {
  return audience.value?.byTier.find((t) => t.tier === tier)?._count ?? 0
}
</script>

<template>
  <UDashboardPanel id="campaigns">
    <template #header>
      <UDashboardNavbar title="Campaigns">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton icon="i-lucide-upload" label="Import audience" color="neutral" variant="outline" @click="importOpen = true" />
          <UButton icon="i-lucide-plus" label="New campaign" @click="addOpen = true" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Audience (engagement proxy)</h3>
        </template>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <p class="text-xs text-muted">Total recipients</p>
            <p class="text-xl font-semibold">{{ audience?.total ?? 0 }}</p>
          </div>
          <div>
            <p class="text-xs text-muted">Tier 1 (most engaged)</p>
            <p class="text-xl font-semibold">{{ tierCount(1) }}</p>
          </div>
          <div>
            <p class="text-xs text-muted">Tier 2</p>
            <p class="text-xl font-semibold">{{ tierCount(2) }}</p>
          </div>
          <div>
            <p class="text-xs text-muted">Tier 3</p>
            <p class="text-xl font-semibold">{{ tierCount(3) }}</p>
          </div>
        </div>
        <p class="text-xs text-muted mt-3">
          {{ audience?.suppressed ?? 0 }} addresses on the suppression list (hard bounces/complaints/unsubscribes) are always excluded.
        </p>
      </UCard>

      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Campaigns</h3>
        </template>
        <UTable :data="campaigns ?? []" :columns="columns" :loading="pending" class="flex-1" />
        <p v-if="campaigns?.length" class="text-xs text-muted mt-2">
          "Send test batch" simulates dispatch against today's remaining IP/ISP quota - no real email is sent (PowerMTA isn't connected yet).
        </p>
      </UCard>

      <UModal v-model:open="addOpen" title="New campaign" :ui="{ content: 'max-w-xl' }">
        <template #body>
          <UForm :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
            <UFormField label="Name" name="name" required>
              <UInput v-model="state.name" class="w-full" />
            </UFormField>
            <UFormField label="Subject" name="subject" required>
              <UInput v-model="state.subject" class="w-full" />
            </UFormField>
            <div class="grid grid-cols-2 gap-4">
              <UFormField label="From name" name="fromName" required>
                <UInput v-model="state.fromName" class="w-full" />
              </UFormField>
              <UFormField label="From email" name="fromEmail" required>
                <UInput v-model="state.fromEmail" class="w-full" />
              </UFormField>
            </div>
            <UFormField label="Body (HTML)" name="bodyHtml" required>
              <UTextarea v-model="state.bodyHtml" :rows="5" class="w-full" />
            </UFormField>
            <UFormField label="Audience" name="audienceTier" description="Sends to this engagement tier and more engaged ones">
              <USelect
                v-model="state.audienceTier"
                :items="[{ label: 'Tier 1 only (most engaged)', value: 1 }, { label: 'Tier 1-2', value: 2 }, { label: 'Tier 1-3 (everyone)', value: 3 }]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField label="List-Unsubscribe mailto" name="listUnsubscribeMailto" description="Required by Gmail/Yahoo for bulk senders">
              <UInput v-model="state.listUnsubscribeMailto" placeholder="unsubscribe@clientdomain.com" class="w-full" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="addOpen = false" />
              <UButton type="submit" label="Create campaign" :loading="adding" />
            </div>
          </UForm>
        </template>
      </UModal>

      <UModal v-model:open="importOpen" title="Import audience" description="Paste CSV: one 'email,YYYY-MM-DD' per line (date = last in-app activity).">
        <template #body>
          <UTextarea v-model="csvText" :rows="10" placeholder="user@example.com,2026-06-01" class="w-full font-mono text-sm" />
          <div class="flex justify-end gap-2 mt-4">
            <UButton color="neutral" variant="outline" label="Cancel" @click="importOpen = false" />
            <UButton label="Import" :loading="importing" @click="onImport" />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
