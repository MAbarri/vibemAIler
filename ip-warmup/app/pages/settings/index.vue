<script setup lang="ts">
import { h, resolveComponent } from 'vue'
import { z } from 'zod'
import type { FormSubmitEvent, TableColumn } from '@nuxt/ui'

interface SeedAccount {
  id: number
  provider: 'gmail_workspace' | 'outlook'
  address: string
  username: string | null
  credentialsRef: string
  hasSecret: boolean
}

interface SeedAccountsResponse {
  total: number
  page: number
  pageSize: number
  accounts: SeedAccount[]
}

interface IntegrationSetting {
  key: string
  label: string
  isSecret: boolean
  configured: boolean
  value: string
  updatedAt: string | null
}

interface RampConfig {
  anchors: { day: number; totalVolume: number }[]
  ceiling: number
  ispSplit: { gmail: number; outlook: number; other: number }
}

interface DecisionSettings {
  spamtrapEnabled: boolean
  blacklistEnabled: boolean
  sndsEnabled: boolean
  seedSpamWarningEnabled: boolean
  seedSpamPauseEnabled: boolean
  complaintRateEnabled: boolean
  hardBounceRateEnabled: boolean
  softBounceRateEnabled: boolean
  gmailSpamRateEnabled: boolean
  complaintRateWarning: number
  complaintRateCritical: number
  hardBounceRateWarning: number
  hardBounceRateCritical: number
  softBounceRateWarning: number
  gmailSpamRateWarning: number
  gmailSpamRateCritical: number
  seedSpamRepeatedThreshold: number
  seedSpamCorrectionGraceMinutes: number
}

interface OAuthStatus {
  provider: string
  connected: boolean
  clientId: string | null
  scope: string | null
  expiresAt: string | null
}

const toast = useToast()

const UButton = resolveComponent('UButton')
const UCheckbox = resolveComponent('UCheckbox')

// --- Seed accounts (paginated/searchable - bulk CSV import can bring in ~4,000 rows) ---
const seedPage = ref(1)
const seedPageSize = ref(50)
const seedSearch = ref('')
const selectedSeedIds = ref<number[]>([])

const {
  data: seedAccountsResp,
  refresh: refreshSeedAccounts,
  pending: seedAccountsPending,
} = await useFetch<SeedAccountsResponse>('/api/seed-accounts', {
  query: computed(() => ({ page: seedPage.value, pageSize: seedPageSize.value, search: seedSearch.value || undefined })),
})

const { data: settings, refresh: refreshSettings } = await useFetch<IntegrationSetting[]>('/api/integration-settings')
const { data: rampConfig, refresh: refreshRampConfig } = await useFetch<RampConfig>('/api/ramp-settings')
const { data: decisionSettingsData, refresh: refreshDecisionSettings } = await useFetch<DecisionSettings>('/api/decision-settings')
const { data: postmasterStatus, refresh: refreshPostmasterStatus } = await useFetch<OAuthStatus>('/api/oauth/google-postmaster/status')
const { data: sndsStatus, refresh: refreshSndsStatus } = await useFetch<OAuthStatus>('/api/oauth/microsoft-snds/status')

const seedTotalPages = computed(() => Math.max(1, Math.ceil((seedAccountsResp.value?.total ?? 0) / seedPageSize.value)))
const allOnPageSelected = computed(() => {
  const rows = seedAccountsResp.value?.accounts ?? []
  return rows.length > 0 && rows.every((r) => selectedSeedIds.value.includes(r.id))
})

function toggleSeedSelection(id: number) {
  const idx = selectedSeedIds.value.indexOf(id)
  if (idx === -1) selectedSeedIds.value.push(id)
  else selectedSeedIds.value.splice(idx, 1)
}

function toggleSelectAllOnPage() {
  const rows = seedAccountsResp.value?.accounts ?? []
  if (allOnPageSelected.value) {
    selectedSeedIds.value = selectedSeedIds.value.filter((id) => !rows.some((r) => r.id === id))
  } else {
    const ids = new Set(selectedSeedIds.value)
    for (const r of rows) ids.add(r.id)
    selectedSeedIds.value = [...ids]
  }
}

const bulkDeleting = ref(false)
async function bulkDeleteSelected() {
  if (selectedSeedIds.value.length === 0) return
  bulkDeleting.value = true
  try {
    const res = await $fetch<{ deleted: number }>('/api/seed-accounts/bulk-delete', {
      method: 'POST',
      body: { ids: selectedSeedIds.value },
    })
    toast.add({ title: `Deleted ${res.deleted} seed accounts`, color: 'success' })
    selectedSeedIds.value = []
    await refreshSeedAccounts()
  } catch (err: any) {
    toast.add({ title: 'Bulk delete failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    bulkDeleting.value = false
  }
}

const syncingSeedsToRecipientList = ref(false)
async function syncSeedsToRecipientList() {
  syncingSeedsToRecipientList.value = true
  try {
    const res = await $fetch<{ recipientListId: number; totalSeeds: number; imported: number }>(
      '/api/seed-accounts/sync-to-recipient-list',
      { method: 'POST' },
    )
    toast.add({
      title: `Synced ${res.totalSeeds} seed addresses`,
      description: `${res.imported} newly added to the "Seed Accounts" recipient list.`,
      color: 'success',
    })
  } catch (err: any) {
    toast.add({ title: 'Sync failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    syncingSeedsToRecipientList.value = false
  }
}

const seedColumns: TableColumn<SeedAccount>[] = [
  {
    id: 'select',
    header: () => h(UCheckbox, { modelValue: allOnPageSelected.value, 'onUpdate:modelValue': toggleSelectAllOnPage }),
    cell: ({ row }) =>
      h(UCheckbox, {
        modelValue: selectedSeedIds.value.includes(row.original.id),
        'onUpdate:modelValue': () => toggleSeedSelection(row.original.id),
      }),
  },
  {
    id: 'provider',
    header: 'Provider',
    cell: ({ row }) => providerLabel[row.original.provider],
  },
  { accessorKey: 'address', header: 'Address' },
  { id: 'username', header: 'Username', cell: ({ row }) => row.original.username || row.original.address },
  {
    id: 'secret',
    header: 'Secret',
    cell: ({ row }) => (row.original.hasSecret ? 'configured' : 'not set'),
  },
  {
    id: 'actions',
    header: '',
    meta: { class: { td: 'text-right' } },
    cell: ({ row }) =>
      h(UButton, {
        icon: 'i-lucide-trash-2',
        size: 'xs',
        color: 'error',
        variant: 'ghost',
        onClick: () => removeSeedAccount(row.original.id),
      }),
  },
]

// --- Bulk CSV import ---
const bulkImportOpen = ref(false)
const bulkImporting = ref(false)
const bulkImportProvider = ref<'gmail_workspace' | 'outlook'>('gmail_workspace')
const bulkImportCsv = ref('')

async function onBulkImport() {
  if (!bulkImportCsv.value.trim()) {
    toast.add({ title: 'Paste CSV content first', color: 'warning' })
    return
  }
  bulkImporting.value = true
  try {
    const res = await $fetch<{ imported: number; skipped: number }>('/api/seed-accounts/import', {
      method: 'POST',
      body: { provider: bulkImportProvider.value, csv: bulkImportCsv.value },
    })
    toast.add({ title: `Imported ${res.imported} seed accounts (${res.skipped} skipped)`, color: 'success' })
    bulkImportOpen.value = false
    bulkImportCsv.value = ''
    seedPage.value = 1
    await refreshSeedAccounts()
  } catch (err: any) {
    toast.add({ title: 'Bulk import failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    bulkImporting.value = false
  }
}

// --- Seed accounts: add one-by-one ---

const addSeedOpen = ref(false)
const addingSeed = ref(false)

const seedSchema = z.object({
  provider: z.enum(['gmail_workspace', 'outlook']),
  address: z.string().email(),
  credentialsRef: z.string().min(1, 'e.g. "vault://seed-accounts/seed1" or "1Password: Seed Accounts"'),
  secret: z.string().optional(),
})
type SeedSchema = z.output<typeof seedSchema>

const seedState = reactive<Partial<SeedSchema>>({
  provider: 'gmail_workspace',
  address: '',
  credentialsRef: '',
  secret: '',
})

async function onSeedSubmit(event: FormSubmitEvent<SeedSchema>) {
  addingSeed.value = true
  try {
    await $fetch('/api/seed-accounts', { method: 'POST', body: event.data })
    toast.add({ title: 'Seed account added', color: 'success' })
    addSeedOpen.value = false
    Object.assign(seedState, { provider: 'gmail_workspace', address: '', credentialsRef: '', secret: '' })
    await refreshSeedAccounts()
  } catch (err: any) {
    toast.add({ title: 'Failed to add seed account', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    addingSeed.value = false
  }
}

async function removeSeedAccount(id: number) {
  await $fetch(`/api/seed-accounts/${id}`, { method: 'DELETE' })
  await refreshSeedAccounts()
}

const providerLabel: Record<string, string> = { gmail_workspace: 'Gmail Workspace', outlook: 'Outlook' }

// --- Integration settings (PowerMTA log path, JMRP IMAP mailbox) ---
const settingInputs = reactive<Record<string, string>>({})
const savingKey = ref<string | null>(null)

async function saveSetting(setting: IntegrationSetting) {
  const value = settingInputs[setting.key]
  if (!value) {
    toast.add({ title: 'Enter a value first', color: 'warning' })
    return
  }
  savingKey.value = setting.key
  try {
    await $fetch('/api/integration-settings', {
      method: 'POST',
      body: { key: setting.key, value, isSecret: setting.isSecret },
    })
    toast.add({ title: 'Saved', color: 'success' })
    settingInputs[setting.key] = ''
    await refreshSettings()
  } catch (err: any) {
    toast.add({ title: 'Failed to save', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    savingKey.value = null
  }
}

// --- Ramp curve ---
const rampAnchors = ref<{ day: number; totalVolume: number }[]>([])
const rampCeiling = ref(100000)
const rampGmailSplit = ref(0.4)
const rampOutlookSplit = ref(0.4)
const rampOtherSplit = ref(0.2)
const savingRamp = ref(false)

watchEffect(() => {
  if (!rampConfig.value) return
  rampAnchors.value = rampConfig.value.anchors.map((a) => ({ ...a }))
  rampCeiling.value = rampConfig.value.ceiling
  rampGmailSplit.value = rampConfig.value.ispSplit.gmail
  rampOutlookSplit.value = rampConfig.value.ispSplit.outlook
  rampOtherSplit.value = rampConfig.value.ispSplit.other
})

const splitSum = computed(() => rampGmailSplit.value + rampOutlookSplit.value + rampOtherSplit.value)

function addAnchorRow() {
  const lastDay = rampAnchors.value.at(-1)?.day ?? 0
  rampAnchors.value.push({ day: lastDay + 1, totalVolume: 0 })
}
function removeAnchorRow(index: number) {
  rampAnchors.value.splice(index, 1)
}

async function saveRampCurve() {
  if (Math.abs(splitSum.value - 1) > 0.01) {
    toast.add({ title: 'ISP split must add up to 1.0', description: `Currently ${splitSum.value.toFixed(2)}`, color: 'warning' })
    return
  }
  savingRamp.value = true
  try {
    await $fetch('/api/ramp-settings', {
      method: 'POST',
      body: {
        anchors: rampAnchors.value,
        ceilingVolume: rampCeiling.value,
        gmailSplit: rampGmailSplit.value,
        outlookSplit: rampOutlookSplit.value,
        otherSplit: rampOtherSplit.value,
      },
    })
    toast.add({ title: 'Ramp curve saved', color: 'success' })
    await refreshRampConfig()
  } catch (err: any) {
    toast.add({ title: 'Failed to save', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    savingRamp.value = false
  }
}

// --- Pause & Freeze Triggers (decision engine) ---
// Rate thresholds are edited as percentages (e.g. "0.10" meaning 0.10%)
// for readability - converted to/from the underlying fraction (0.0010) at
// the fetch/save boundary.
const triggerToggles = reactive({
  spamtrapEnabled: true,
  blacklistEnabled: true,
  sndsEnabled: true,
  seedSpamWarningEnabled: true,
  seedSpamPauseEnabled: true,
  complaintRateEnabled: true,
  hardBounceRateEnabled: true,
  softBounceRateEnabled: true,
  gmailSpamRateEnabled: true,
})
const complaintRateWarningPct = ref(0.10)
const complaintRateCriticalPct = ref(0.30)
const hardBounceRateWarningPct = ref(2)
const hardBounceRateCriticalPct = ref(5)
const softBounceRateWarningPct = ref(10)
const gmailSpamRateWarningPct = ref(0.08)
const gmailSpamRateCriticalPct = ref(0.10)
const seedSpamRepeatedThreshold = ref(2)
const seedSpamCorrectionGraceMinutes = ref(60)
const savingDecisionSettings = ref(false)

watchEffect(() => {
  const d = decisionSettingsData.value
  if (!d) return
  Object.assign(triggerToggles, {
    spamtrapEnabled: d.spamtrapEnabled,
    blacklistEnabled: d.blacklistEnabled,
    sndsEnabled: d.sndsEnabled,
    seedSpamWarningEnabled: d.seedSpamWarningEnabled,
    seedSpamPauseEnabled: d.seedSpamPauseEnabled,
    complaintRateEnabled: d.complaintRateEnabled,
    hardBounceRateEnabled: d.hardBounceRateEnabled,
    softBounceRateEnabled: d.softBounceRateEnabled,
    gmailSpamRateEnabled: d.gmailSpamRateEnabled,
  })
  complaintRateWarningPct.value = d.complaintRateWarning * 100
  complaintRateCriticalPct.value = d.complaintRateCritical * 100
  hardBounceRateWarningPct.value = d.hardBounceRateWarning * 100
  hardBounceRateCriticalPct.value = d.hardBounceRateCritical * 100
  softBounceRateWarningPct.value = d.softBounceRateWarning * 100
  gmailSpamRateWarningPct.value = d.gmailSpamRateWarning * 100
  gmailSpamRateCriticalPct.value = d.gmailSpamRateCritical * 100
  seedSpamRepeatedThreshold.value = d.seedSpamRepeatedThreshold
  seedSpamCorrectionGraceMinutes.value = d.seedSpamCorrectionGraceMinutes
})

async function saveDecisionSettings() {
  savingDecisionSettings.value = true
  try {
    await $fetch('/api/decision-settings', {
      method: 'POST',
      body: {
        ...triggerToggles,
        complaintRateWarning: complaintRateWarningPct.value / 100,
        complaintRateCritical: complaintRateCriticalPct.value / 100,
        hardBounceRateWarning: hardBounceRateWarningPct.value / 100,
        hardBounceRateCritical: hardBounceRateCriticalPct.value / 100,
        softBounceRateWarning: softBounceRateWarningPct.value / 100,
        gmailSpamRateWarning: gmailSpamRateWarningPct.value / 100,
        gmailSpamRateCritical: gmailSpamRateCriticalPct.value / 100,
        seedSpamRepeatedThreshold: seedSpamRepeatedThreshold.value,
        seedSpamCorrectionGraceMinutes: seedSpamCorrectionGraceMinutes.value,
      },
    })
    toast.add({ title: 'Pause & freeze triggers saved', color: 'success' })
    await refreshDecisionSettings()
  } catch (err: any) {
    toast.add({ title: 'Failed to save', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    savingDecisionSettings.value = false
  }
}

// --- Reputation API OAuth connections ---
const oauthClientInputs = reactive<Record<string, { clientId: string; clientSecret: string }>>({
  'google-postmaster': { clientId: '', clientSecret: '' },
  'microsoft-snds': { clientId: '', clientSecret: '' },
})
const savingOAuthClient = ref<string | null>(null)

async function saveOAuthClient(slug: 'google-postmaster' | 'microsoft-snds') {
  const input = oauthClientInputs[slug]
  if (!input.clientId || !input.clientSecret) {
    toast.add({ title: 'Client ID and Client Secret are both required', color: 'warning' })
    return
  }
  savingOAuthClient.value = slug
  try {
    await $fetch(`/api/oauth/${slug}/client-credentials`, { method: 'POST', body: input })
    toast.add({ title: 'OAuth client saved - click Connect next', color: 'success' })
    if (slug === 'google-postmaster') await refreshPostmasterStatus()
    else await refreshSndsStatus()
  } catch (err: any) {
    toast.add({ title: 'Failed to save', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    savingOAuthClient.value = null
  }
}

function connect(slug: string) {
  window.location.href = `/api/oauth/${slug}/start`
}
</script>

<template>
  <UDashboardPanel id="settings">
    <template #header>
      <UDashboardNavbar title="Settings & Integrations">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Ramp curve</h3>
        </template>
        <p class="text-xs text-muted mb-3">
          Day → total daily volume anchors (interpolated geometrically in between), the steady-state ceiling once the
          curve flattens out, and the ISP split applied to each day's total. Leave empty to use the plan's defaults.
        </p>
        <div class="space-y-2">
          <div v-for="(anchor, i) in rampAnchors" :key="i" class="flex items-center gap-2">
            <UFormField label="Day" class="w-24">
              <UInput v-model.number="anchor.day" type="number" :min="1" class="w-full" />
            </UFormField>
            <UFormField label="Total volume/day" class="flex-1">
              <UInput v-model.number="anchor.totalVolume" type="number" :min="1" class="w-full" />
            </UFormField>
            <UButton icon="i-lucide-trash-2" color="error" variant="ghost" size="sm" class="mt-5" @click="removeAnchorRow(i)" />
          </div>
          <UButton icon="i-lucide-plus" label="Add anchor day" size="xs" color="neutral" variant="outline" @click="addAnchorRow" />
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
          <UFormField label="Steady-state ceiling">
            <UInput v-model.number="rampCeiling" type="number" :min="1" class="w-full" />
          </UFormField>
          <UFormField label="Gmail split">
            <UInput v-model.number="rampGmailSplit" type="number" step="0.01" :min="0" :max="1" class="w-full" />
          </UFormField>
          <UFormField label="Outlook split">
            <UInput v-model.number="rampOutlookSplit" type="number" step="0.01" :min="0" :max="1" class="w-full" />
          </UFormField>
          <UFormField label="Other split">
            <UInput v-model.number="rampOtherSplit" type="number" step="0.01" :min="0" :max="1" class="w-full" />
          </UFormField>
        </div>
        <p class="text-xs mt-2" :class="Math.abs(splitSum - 1) > 0.01 ? 'text-error' : 'text-muted'">
          Split total: {{ splitSum.toFixed(2) }} (must equal 1.00)
        </p>
        <div class="flex justify-end mt-3">
          <UButton label="Save ramp curve" :loading="savingRamp" @click="saveRampCurve" />
        </div>
      </UCard>

      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Pause & freeze triggers</h3>
        </template>
        <p class="text-xs text-muted mb-4">
          Every signal the automatic ramp-scheduler (runs daily at 00:05 UTC) can act on - toggle any of them off to
          stop that signal from ever pausing/freezing/rolling back an IP, and tune the thresholds that trigger the
          rest. Disabling a trigger doesn't erase its history, just stops it from affecting future decisions.
        </p>

        <div class="space-y-4">
          <div class="flex items-center justify-between py-2 border-b border-default">
            <div>
              <p class="text-sm font-medium">Spamtrap-pattern bounce</p>
              <p class="text-xs text-muted">Pauses immediately on any hit - no threshold.</p>
            </div>
            <USwitch v-model="triggerToggles.spamtrapEnabled" />
          </div>

          <div class="flex items-center justify-between py-2 border-b border-default">
            <div>
              <p class="text-sm font-medium">Blacklist (DNSBL) hit</p>
              <p class="text-xs text-muted">Pauses immediately on a real listing - no threshold.</p>
            </div>
            <USwitch v-model="triggerToggles.blacklistEnabled" />
          </div>

          <div class="flex items-center justify-between py-2 border-b border-default">
            <div>
              <p class="text-sm font-medium">Microsoft SNDS status</p>
              <p class="text-xs text-muted">Yellow freezes, red pauses immediately.</p>
            </div>
            <USwitch v-model="triggerToggles.sndsEnabled" />
          </div>

          <div class="flex items-center justify-between py-2 border-b border-default">
            <div>
              <p class="text-sm font-medium">Seed spam placement - single seed (freeze)</p>
              <p class="text-xs text-muted">Any one seed landing in spam this window.</p>
            </div>
            <USwitch v-model="triggerToggles.seedSpamWarningEnabled" />
          </div>

          <div class="py-2 border-b border-default">
            <div class="flex items-center justify-between">
              <div>
                <p class="text-sm font-medium">Seed spam placement - repeated (pause)</p>
                <p class="text-xs text-muted">The trigger that's been auto-pausing IPs - tune it below instead of just disabling it.</p>
              </div>
              <USwitch v-model="triggerToggles.seedSpamPauseEnabled" />
            </div>
            <div class="grid grid-cols-2 gap-3 mt-3">
              <UFormField label="Distinct seeds required" description="Was hardcoded >= 2">
                <UInput v-model.number="seedSpamRepeatedThreshold" type="number" :min="1" class="w-full" />
              </UFormField>
              <UFormField label="Correction grace period (minutes)" description="Uncorrected spam hits younger than this don't count">
                <UInput v-model.number="seedSpamCorrectionGraceMinutes" type="number" :min="0" class="w-full" />
              </UFormField>
            </div>
          </div>

          <div class="py-2 border-b border-default">
            <div class="flex items-center justify-between">
              <p class="text-sm font-medium">Complaint rate</p>
              <USwitch v-model="triggerToggles.complaintRateEnabled" />
            </div>
            <div class="grid grid-cols-2 gap-3 mt-3">
              <UFormField label="Warning % (freeze)">
                <UInput v-model.number="complaintRateWarningPct" type="number" step="0.01" :min="0" class="w-full" />
              </UFormField>
              <UFormField label="Critical % (rollback 50%)">
                <UInput v-model.number="complaintRateCriticalPct" type="number" step="0.01" :min="0" class="w-full" />
              </UFormField>
            </div>
          </div>

          <div class="py-2 border-b border-default">
            <div class="flex items-center justify-between">
              <p class="text-sm font-medium">Hard bounce rate</p>
              <USwitch v-model="triggerToggles.hardBounceRateEnabled" />
            </div>
            <div class="grid grid-cols-2 gap-3 mt-3">
              <UFormField label="Warning % (freeze)">
                <UInput v-model.number="hardBounceRateWarningPct" type="number" step="0.1" :min="0" class="w-full" />
              </UFormField>
              <UFormField label="Critical % (rollback 50%)">
                <UInput v-model.number="hardBounceRateCriticalPct" type="number" step="0.1" :min="0" class="w-full" />
              </UFormField>
            </div>
          </div>

          <div class="py-2 border-b border-default">
            <div class="flex items-center justify-between">
              <p class="text-sm font-medium">Soft bounce / deferral rate</p>
              <USwitch v-model="triggerToggles.softBounceRateEnabled" />
            </div>
            <UFormField label="Warning % (freeze)" class="mt-3 max-w-xs">
              <UInput v-model.number="softBounceRateWarningPct" type="number" step="0.1" :min="0" class="w-full" />
            </UFormField>
          </div>

          <div class="py-2">
            <div class="flex items-center justify-between">
              <p class="text-sm font-medium">Gmail Postmaster spam rate</p>
              <USwitch v-model="triggerToggles.gmailSpamRateEnabled" />
            </div>
            <div class="grid grid-cols-2 gap-3 mt-3">
              <UFormField label="Warning % (freeze)">
                <UInput v-model.number="gmailSpamRateWarningPct" type="number" step="0.01" :min="0" class="w-full" />
              </UFormField>
              <UFormField label="Critical % (rollback 50%)">
                <UInput v-model.number="gmailSpamRateCriticalPct" type="number" step="0.01" :min="0" class="w-full" />
              </UFormField>
            </div>
          </div>
        </div>

        <div class="flex justify-end mt-4">
          <UButton label="Save pause & freeze triggers" :loading="savingDecisionSettings" @click="saveDecisionSettings" />
        </div>
      </UCard>

      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Reputation API connections</h3>
        </template>
        <p class="text-xs text-muted mb-3">
          Both Google Postmaster Tools and Microsoft SNDS are OAuth-2.0-user-consent-only APIs (no service-account/API-key
          mode exists for either) - register an OAuth client for each in Google Cloud Console / Azure AD app
          registration first, save its Client ID/Secret below, then click Connect to complete the one-time consent flow.
        </p>

        <div class="space-y-4">
          <div class="pb-4 border-b border-default">
            <div class="flex items-center gap-2 mb-2">
              <span class="text-sm font-medium">Google Postmaster Tools</span>
              <UBadge :color="postmasterStatus?.connected ? 'success' : 'neutral'" variant="subtle" size="sm">
                {{ postmasterStatus?.connected ? 'Connected' : 'Not connected' }}
              </UBadge>
            </div>
            <div class="flex gap-2">
              <UInput v-model="oauthClientInputs['google-postmaster'].clientId" placeholder="OAuth Client ID" class="flex-1" />
              <UInput v-model="oauthClientInputs['google-postmaster'].clientSecret" type="password" placeholder="OAuth Client Secret" class="flex-1" />
              <UButton label="Save" variant="outline" color="neutral" :loading="savingOAuthClient === 'google-postmaster'" @click="saveOAuthClient('google-postmaster')" />
              <UButton label="Connect" @click="connect('google-postmaster')" />
            </div>
          </div>

          <div>
            <div class="flex items-center gap-2 mb-2">
              <span class="text-sm font-medium">Microsoft SNDS</span>
              <UBadge :color="sndsStatus?.connected ? 'success' : 'neutral'" variant="subtle" size="sm">
                {{ sndsStatus?.connected ? 'Connected' : 'Not connected' }}
              </UBadge>
            </div>
            <div class="flex gap-2">
              <UInput v-model="oauthClientInputs['microsoft-snds'].clientId" placeholder="OAuth Client ID" class="flex-1" />
              <UInput v-model="oauthClientInputs['microsoft-snds'].clientSecret" type="password" placeholder="OAuth Client Secret" class="flex-1" />
              <UButton label="Save" variant="outline" color="neutral" :loading="savingOAuthClient === 'microsoft-snds'" @click="saveOAuthClient('microsoft-snds')" />
              <UButton label="Connect" @click="connect('microsoft-snds')" />
            </div>
          </div>
        </div>
      </UCard>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold">Seed accounts</h3>
            <div class="flex gap-2">
              <UButton
                v-if="selectedSeedIds.length"
                :label="`Delete ${selectedSeedIds.length} selected`"
                icon="i-lucide-trash-2"
                size="xs"
                color="error"
                variant="outline"
                :loading="bulkDeleting"
                @click="bulkDeleteSelected"
              />
              <UButton
                label="Sync to recipient list"
                icon="i-lucide-refresh-cw"
                size="xs"
                color="neutral"
                variant="outline"
                :loading="syncingSeedsToRecipientList"
                @click="syncSeedsToRecipientList"
              />
              <UButton label="Bulk import CSV" icon="i-lucide-upload" size="xs" color="neutral" variant="outline" @click="bulkImportOpen = true" />
              <UButton label="Add one" icon="i-lucide-plus" size="xs" variant="outline" @click="addSeedOpen = true" />
            </div>
          </div>
        </template>

        <p class="text-xs text-muted mb-3">
          Receive the independent seed-mailbox probe (server/jobs/seed-probe.ts) on a rotating schedule and report back
          inbox vs. spam placement, feeding the ramp decision engine's seed-spam-placement signal.
        </p>
        <p class="text-xs text-muted mb-3">
          "Sync to recipient list" copies every current seed address into a "Seed Accounts" recipient list (Campaigns
          page) - a temporary bridge audience while a real opted-in list isn't wired up yet. Safe to re-run anytime.
        </p>

        <UInput v-model="seedSearch" icon="i-lucide-search" placeholder="Search by address" class="mb-3 max-w-sm" @update:model-value="seedPage = 1" />

        <UTable :data="seedAccountsResp?.accounts ?? []" :columns="seedColumns" :loading="seedAccountsPending" class="flex-1" />

        <div v-if="!seedAccountsResp?.accounts?.length" class="text-sm text-muted mt-2">
          No seed accounts yet. Bulk-import a CSV (email,username,display_name,password - same format as vibemAIler's
          sender lists) or add Gmail Workspace / Outlook.com mailboxes one at a time.
        </div>

        <div v-if="seedAccountsResp && seedAccountsResp.total > seedPageSize" class="flex items-center justify-between mt-3">
          <p class="text-xs text-muted">
            {{ seedAccountsResp.total }} seed accounts - page {{ seedPage }} of {{ seedTotalPages }}
          </p>
          <div class="flex gap-2">
            <UButton size="xs" color="neutral" variant="outline" label="Previous" :disabled="seedPage <= 1" @click="seedPage -= 1" />
            <UButton size="xs" color="neutral" variant="outline" label="Next" :disabled="seedPage >= seedTotalPages" @click="seedPage += 1" />
          </div>
        </div>
      </UCard>

      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Other integrations</h3>
        </template>
        <div v-if="!settings?.length" class="text-sm text-muted">Loading...</div>
        <div v-else class="space-y-4">
          <div v-for="s in settings" :key="s.key" class="flex flex-col gap-1.5 pb-4 border-b border-default last:border-0 last:pb-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-medium">{{ s.label }}</span>
              <UBadge :color="s.configured ? 'success' : 'neutral'" variant="subtle" size="sm">
                {{ s.configured ? 'configured' : 'not set' }}
              </UBadge>
            </div>
            <div class="flex gap-2">
              <UInput
                v-model="settingInputs[s.key]"
                :type="s.isSecret ? 'password' : 'text'"
                :placeholder="s.isSecret ? (s.configured ? '•••••••• (set - enter a new value to replace)' : 'Enter value') : s.value || 'Enter value'"
                class="w-full"
              />
              <UButton label="Save" :loading="savingKey === s.key" @click="saveSetting(s)" />
            </div>
          </div>
        </div>
      </UCard>

      <UModal v-model:open="bulkImportOpen" title="Bulk import seed accounts" :ui="{ content: 'max-w-xl' }">
        <template #body>
          <div class="space-y-4">
            <UFormField label="Provider" description="One provider applies to the whole batch - run this twice to mix Gmail Workspace and Outlook">
              <USelect
                v-model="bulkImportProvider"
                :items="[{ label: 'Gmail Workspace', value: 'gmail_workspace' }, { label: 'Outlook', value: 'outlook' }]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField label="CSV" description="One per line: email,username,display_name,password (same format as vibemAIler's sender lists)">
              <UTextarea v-model="bulkImportCsv" :rows="12" placeholder="seed1@clientworkspace.example,seed1@clientworkspace.example,Seed One,hunter2" class="w-full font-mono text-sm" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="bulkImportOpen = false" />
              <UButton label="Import" :loading="bulkImporting" @click="onBulkImport" />
            </div>
          </div>
        </template>
      </UModal>

      <UModal v-model:open="addSeedOpen" title="Add seed account">
        <template #body>
          <UForm :schema="seedSchema" :state="seedState" class="space-y-4" @submit="onSeedSubmit">
            <UFormField label="Provider" name="provider" required>
              <USelect
                v-model="seedState.provider"
                :items="[{ label: 'Gmail Workspace', value: 'gmail_workspace' }, { label: 'Outlook', value: 'outlook' }]"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField label="Address" name="address" required>
              <UInput v-model="seedState.address" placeholder="seed1@clientworkspace.example" class="w-full" />
            </UFormField>
            <UFormField label="Credentials reference" name="credentialsRef" required description="Where the real credential is documented - not the secret itself">
              <UInput v-model="seedState.credentialsRef" placeholder="vault://seed-accounts/seed1" class="w-full" />
            </UFormField>
            <UFormField label="Secret (app password / token)" name="secret" description="Encrypted at rest, optional for now">
              <UInput v-model="seedState.secret" type="password" class="w-full" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="addSeedOpen = false" />
              <UButton type="submit" label="Add account" :loading="addingSeed" />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
