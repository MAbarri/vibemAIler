<script setup lang="ts">
import { h, resolveComponent } from 'vue'
import { z } from 'zod'
import type { TableColumn, FormSubmitEvent } from '@nuxt/ui'

interface Campaign {
  id: number
  name: string
  subject: string
  subjectVariants: string[]
  fromName: string
  fromEmail: string
  replyTo: string | null
  bodyHtml: string
  bodyHtmlVariants: string[]
  bodyText: string | null
  bodyTextVariants: string[]
  listUnsubscribeMailto: string | null
  listUnsubscribeUrl: string | null
  audienceTier: number
  recipientListId: number | null
  status: 'draft' | 'active' | 'archived'
  _count: { sendEvents: number }
  recipientList: { _count: { recipients: number } } | null
}

interface AudienceStats {
  total: number
  byTier: Array<{ tier: number; _count: number }>
  suppressed: number
}

interface RecipientList {
  id: number
  name: string
  _count: { recipients: number }
}

const UButton = resolveComponent('UButton')
const UBadge = resolveComponent('UBadge')
const UProgress = resolveComponent('UProgress')

const toast = useToast()

const { data: campaigns, refresh: refreshCampaigns, pending } = await useFetch<Campaign[]>('/api/campaigns')
const { data: audience, refresh: refreshAudience } = await useFetch<AudienceStats>('/api/audience/stats')
const { data: recipientLists } = await useFetch<RecipientList[]>('/api/recipient-lists')

// ---------- Next automatic batch countdown ----------
// The dispatch worker checks every 10 minutes (server/lib/worker.ts) - this
// just surfaces when that next check actually is, ticking down live, so
// "is it about to send" isn't a total mystery from the UI. Re-fetched
// periodically (not just once) since a redeploy/restart re-registers the
// job and shifts its timing.
const { data: nextRun, refresh: refreshNextRun } = await useFetch<{ nextRunAt: string | null }>('/api/campaigns/next-run')
const nowTick = ref(Date.now())
const countdownLabel = computed(() => {
  if (!nextRun.value?.nextRunAt) return null
  const ms = new Date(nextRun.value.nextRunAt).getTime() - nowTick.value
  if (ms <= 0) return 'any moment now'
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
})
let tickInterval: ReturnType<typeof setInterval> | undefined
let refreshInterval: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  tickInterval = setInterval(() => { nowTick.value = Date.now() }, 1000)
  refreshInterval = setInterval(() => {
    refreshNextRun()
    refreshCampaigns()
  }, 30_000)
})
onUnmounted(() => {
  clearInterval(tickInterval)
  clearInterval(refreshInterval)
})

const statusColor: Record<string, 'neutral' | 'success' | 'warning'> = {
  draft: 'neutral',
  active: 'success',
  archived: 'warning',
}

const recipientListName = (id: number | null) => recipientLists.value?.find((l) => l.id === id)?.name ?? null

function campaignTotal(campaign: Campaign): number | null {
  return campaign.recipientListId ? campaign.recipientList?._count.recipients ?? null : null
}

const sendingId = ref<number | null>(null)
async function sendBatch(id: number) {
  sendingId.value = id
  try {
    const res = await $fetch<{ sent: number; failed: number; skippedNoQuota: number; skippedNoAudience: boolean; skippedNoSendableIp: boolean }>(
      `/api/campaigns/${id}/send-batch`,
      { method: 'POST' },
    )
    if (res.skippedNoAudience) {
      toast.add({ title: 'No recipients yet', description: 'Attach a recipient list, or import audience data below.', color: 'warning' })
    } else if (res.skippedNoSendableIp) {
      toast.add({ title: 'No sendable IP', description: 'Set SMTP credentials on an active IP first (IP Pool detail page).', color: 'warning' })
    } else {
      toast.add({
        title: `Sent ${res.sent} real emails via PowerMTA`,
        description: [
          res.failed > 0 ? `${res.failed} failed (SMTP rejected)` : null,
          res.skippedNoQuota > 0 ? `${res.skippedNoQuota} skipped - no remaining IP quota today` : null,
        ].filter(Boolean).join(' · ') || undefined,
        color: res.sent > 0 ? 'success' : 'warning',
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
  {
    id: 'audience',
    header: 'Audience',
    cell: ({ row }) =>
      recipientListName(row.original.recipientListId) ?? `Engagement tier <= ${row.original.audienceTier}`,
  },
  {
    accessorKey: 'status',
    header: 'Status',
    cell: ({ row }) => h(UBadge, { variant: 'subtle', color: statusColor[row.original.status] }, () => row.original.status),
  },
  { id: 'sent', header: 'Progress', cell: ({ row }) => {
    const sent = row.original._count.sendEvents
    const total = campaignTotal(row.original)
    if (total === null) {
      return h('span', { class: 'text-sm' }, `${sent} sent`)
    }
    return h('div', { class: 'flex items-center gap-2 min-w-32' }, [
      h(UProgress, { modelValue: sent, max: total, class: 'w-20' }),
      h('span', { class: 'text-xs text-muted whitespace-nowrap' }, `${sent} / ${total}`),
    ])
  } },
  {
    id: 'actions',
    header: '',
    meta: { class: { td: 'text-right' } },
    cell: ({ row }) =>
      h('div', { class: 'flex justify-end gap-2' }, [
        h(UButton, {
          label: 'Edit',
          size: 'xs',
          color: 'neutral',
          variant: 'outline',
          onClick: () => openEdit(row.original),
        }),
        h(UButton, {
          label: 'Send now',
          size: 'xs',
          color: 'primary',
          variant: 'outline',
          loading: sendingId.value === row.original.id,
          onClick: () => sendBatch(row.original.id),
        }),
      ]),
  },
]

// --- New campaign modal ---
const addOpen = ref(false)
const adding = ref(false)

const schema = z.object({
  name: z.string().min(1, 'Required'),
  subject: z.string().min(1, 'Required'),
  subjectVariantsRaw: z.string().optional(),
  fromName: z.string().min(1, 'Required'),
  fromEmail: z.string().email(),
  replyTo: z.string().email().optional().or(z.literal('')),
  bodyHtml: z.string().min(1, 'Required'),
  bodyText: z.string().optional(),
  audienceTier: z.coerce.number().int().min(1).max(3),
  recipientListId: z.coerce.number().int().optional().nullable(),
  listUnsubscribeMailto: z.string().optional(),
})
type Schema = z.output<typeof schema>

const state = reactive<Partial<Schema>>({
  name: '',
  subject: '',
  subjectVariantsRaw: '',
  fromName: '',
  fromEmail: '',
  replyTo: '',
  bodyHtml: '',
  bodyText: '',
  audienceTier: 1,
  recipientListId: null,
  listUnsubscribeMailto: '',
})

function resetState() {
  Object.assign(state, {
    name: '', subject: '', subjectVariantsRaw: '', fromName: '', fromEmail: '', replyTo: '',
    bodyHtml: '', bodyText: '', audienceTier: 1, recipientListId: null, listUnsubscribeMailto: '',
  })
}

async function onSubmit(event: FormSubmitEvent<Schema>) {
  adding.value = true
  try {
    const { subjectVariantsRaw, ...rest } = event.data
    const subjectVariants = (subjectVariantsRaw || '').split('\n').map((s) => s.trim()).filter(Boolean)
    await $fetch('/api/campaigns', { method: 'POST', body: { ...rest, subjectVariants } })
    toast.add({ title: 'Campaign created', color: 'success' })
    addOpen.value = false
    resetState()
    await refreshCampaigns()
  } catch (err: any) {
    toast.add({ title: 'Failed to create campaign', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    adding.value = false
  }
}

// --- Edit campaign modal ---
const editOpen = ref(false)
const editing = ref(false)
const editId = ref<number | null>(null)

const editSchema = schema.extend({
  status: z.enum(['draft', 'active', 'archived']),
})
type EditSchema = z.output<typeof editSchema>

const editState = reactive<Partial<EditSchema>>({})

function openEdit(campaign: Campaign) {
  editId.value = campaign.id
  Object.assign(editState, {
    name: campaign.name,
    subject: campaign.subject,
    subjectVariantsRaw: campaign.subjectVariants.join('\n'),
    fromName: campaign.fromName,
    fromEmail: campaign.fromEmail,
    replyTo: campaign.replyTo ?? '',
    bodyHtml: campaign.bodyHtml,
    bodyText: campaign.bodyText ?? '',
    audienceTier: campaign.audienceTier,
    recipientListId: campaign.recipientListId,
    listUnsubscribeMailto: campaign.listUnsubscribeMailto ?? '',
    status: campaign.status,
  })
  editOpen.value = true
}

async function onEditSubmit(event: FormSubmitEvent<EditSchema>) {
  if (editId.value === null) return
  editing.value = true
  try {
    const { subjectVariantsRaw, ...rest } = event.data
    const subjectVariants = (subjectVariantsRaw || '').split('\n').map((s) => s.trim()).filter(Boolean)
    await $fetch(`/api/campaigns/${editId.value}`, { method: 'PATCH', body: { ...rest, subjectVariants } })
    toast.add({ title: 'Campaign saved', color: 'success' })
    editOpen.value = false
    await refreshCampaigns()
  } catch (err: any) {
    toast.add({ title: 'Failed to save campaign', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    editing.value = false
  }
}

// --- Import audience modal (legacy engagement-proxy tiering, still supported as a fallback) ---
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
          <h3 class="text-sm font-semibold">Engagement-proxy audience (legacy fallback)</h3>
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
          {{ audience?.suppressed ?? 0 }} addresses on the suppression list (hard bounces/complaints/unsubscribes) are
          always excluded, regardless of which audience source a campaign uses. For a real, directly-configurable
          recipient list instead of this tiering proxy, use <strong>Recipient Lists</strong> in the sidebar.
        </p>
      </UCard>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold">Campaigns</h3>
            <p v-if="countdownLabel" class="text-xs text-muted">
              Next automatic batch: <span class="font-medium text-default">{{ countdownLabel }}</span>
            </p>
          </div>
        </template>
        <UTable :data="campaigns ?? []" :columns="columns" :loading="pending" class="flex-1" />
        <p v-if="campaigns?.length" class="text-xs text-muted mt-2">
          "Send now" dispatches real email through PowerMTA, respecting each IP's remaining per-ISP quota for today -
          running it again later (or waiting for the automatic periodic job) picks up wherever it left off.
        </p>
      </UCard>

      <UModal v-model:open="addOpen" title="New campaign" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <UForm :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
            <UFormField label="Name" name="name" required>
              <UInput v-model="state.name" class="w-full" />
            </UFormField>
            <UFormField label="Subject" name="subject" required>
              <UInput v-model="state.subject" class="w-full" />
            </UFormField>
            <UFormField label="Additional subject variants" name="subjectVariantsRaw" description="One per line - rotated round-robin alongside the primary subject above">
              <UTextarea v-model="state.subjectVariantsRaw" :rows="2" class="w-full" />
            </UFormField>
            <div class="grid grid-cols-2 gap-4">
              <UFormField label="From name" name="fromName" required>
                <UInput v-model="state.fromName" class="w-full" />
              </UFormField>
              <UFormField label="From email" name="fromEmail" required>
                <UInput v-model="state.fromEmail" class="w-full" />
              </UFormField>
            </div>
            <UFormField label="Reply-To" name="replyTo" description="A real, monitored mailbox - decoupled from the SMTP login">
              <UInput v-model="state.replyTo" placeholder="offers@marketing.amazonhomepicks.com" class="w-full" />
            </UFormField>
            <UFormField label="Body (HTML)" name="bodyHtml" required>
              <UTextarea v-model="state.bodyHtml" :rows="5" class="w-full" placeholder="Supports {{first_name}} and {{email}} placeholders" />
            </UFormField>
            <UFormField label="Body (plain text)" name="bodyText" description="Required for a healthy deliverability score (avoids the image/HTML-only spam signal)">
              <UTextarea v-model="state.bodyText" :rows="3" class="w-full" />
            </UFormField>
            <UFormField label="Recipient list" name="recipientListId" description="Pick a configured list, or leave unset to fall back to engagement-tier targeting">
              <USelect
                v-model="state.recipientListId"
                :items="[{ label: 'None - use engagement tier below', value: null }, ...(recipientLists ?? []).map((l) => ({ label: `${l.name} (${l._count.recipients})`, value: l.id }))]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField v-if="!state.recipientListId" label="Audience tier" name="audienceTier" description="Sends to this tier and more engaged ones">
              <USelect
                v-model="state.audienceTier"
                :items="[{ label: 'Tier 1 only (most engaged)', value: 1 }, { label: 'Tier 1-2', value: 2 }, { label: 'Tier 1-3 (everyone)', value: 3 }]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField label="List-Unsubscribe mailto" name="listUnsubscribeMailto" description="Required by Gmail/Yahoo for bulk senders - combined with a real one-click unsubscribe link automatically">
              <UInput v-model="state.listUnsubscribeMailto" placeholder="unsubscribe@amazonhomepicks.com" class="w-full" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="addOpen = false" />
              <UButton type="submit" label="Create campaign" :loading="adding" />
            </div>
          </UForm>
        </template>
      </UModal>

      <UModal v-model:open="editOpen" title="Edit campaign" :ui="{ content: 'max-w-2xl' }">
        <template #body>
          <UForm :schema="editSchema" :state="editState" class="space-y-4" @submit="onEditSubmit">
            <UFormField label="Name" name="name" required>
              <UInput v-model="editState.name" class="w-full" />
            </UFormField>
            <UFormField label="Subject" name="subject" required>
              <UInput v-model="editState.subject" class="w-full" />
            </UFormField>
            <UFormField label="Additional subject variants" name="subjectVariantsRaw" description="One per line - rotated round-robin alongside the primary subject above">
              <UTextarea v-model="editState.subjectVariantsRaw" :rows="2" class="w-full" />
            </UFormField>
            <div class="grid grid-cols-2 gap-4">
              <UFormField label="From name" name="fromName" required>
                <UInput v-model="editState.fromName" class="w-full" />
              </UFormField>
              <UFormField label="From email" name="fromEmail" required>
                <UInput v-model="editState.fromEmail" class="w-full" />
              </UFormField>
            </div>
            <UFormField label="Reply-To" name="replyTo" description="A real, monitored mailbox - decoupled from the SMTP login">
              <UInput v-model="editState.replyTo" placeholder="offers@marketing.amazonhomepicks.com" class="w-full" />
            </UFormField>
            <UFormField label="Body (HTML)" name="bodyHtml" required>
              <UTextarea v-model="editState.bodyHtml" :rows="10" class="w-full font-mono text-sm" placeholder="Supports {{first_name}}, {{email}} and {{unsubscribe_url}} placeholders" />
            </UFormField>
            <UFormField label="Body (plain text)" name="bodyText" description="Required for a healthy deliverability score (avoids the image/HTML-only spam signal)">
              <UTextarea v-model="editState.bodyText" :rows="6" class="w-full font-mono text-sm" />
            </UFormField>
            <UFormField label="Recipient list" name="recipientListId" description="Pick a configured list, or leave unset to fall back to engagement-tier targeting">
              <USelect
                v-model="editState.recipientListId"
                :items="[{ label: 'None - use engagement tier below', value: null }, ...(recipientLists ?? []).map((l) => ({ label: `${l.name} (${l._count.recipients})`, value: l.id }))]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField v-if="!editState.recipientListId" label="Audience tier" name="audienceTier" description="Sends to this tier and more engaged ones">
              <USelect
                v-model="editState.audienceTier"
                :items="[{ label: 'Tier 1 only (most engaged)', value: 1 }, { label: 'Tier 1-2', value: 2 }, { label: 'Tier 1-3 (everyone)', value: 3 }]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField label="List-Unsubscribe mailto" name="listUnsubscribeMailto" description="Required by Gmail/Yahoo for bulk senders - combined with a real one-click unsubscribe link automatically">
              <UInput v-model="editState.listUnsubscribeMailto" placeholder="unsubscribe@amazonhomepicks.com" class="w-full" />
            </UFormField>
            <UFormField label="Status" name="status" description="'draft' and 'active' both send automatically every 10 minutes once they have an audience + sendable IP - 'archived' is the only status that stops it">
              <USelect
                v-model="editState.status"
                :items="[{ label: 'Draft', value: 'draft' }, { label: 'Active', value: 'active' }, { label: 'Archived (stops sending)', value: 'archived' }]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="editOpen = false" />
              <UButton type="submit" label="Save changes" :loading="editing" />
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
