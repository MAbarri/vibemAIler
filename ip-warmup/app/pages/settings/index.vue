<script setup lang="ts">
import { z } from 'zod'
import type { FormSubmitEvent } from '@nuxt/ui'

interface SeedAccount {
  id: number
  provider: 'gmail_workspace' | 'outlook'
  address: string
  credentialsRef: string
  hasSecret: boolean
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

interface OAuthStatus {
  provider: string
  connected: boolean
  clientId: string | null
  scope: string | null
  expiresAt: string | null
}

const toast = useToast()

const { data: seedAccounts, refresh: refreshSeedAccounts } = await useFetch<SeedAccount[]>('/api/seed-accounts')
const { data: settings, refresh: refreshSettings } = await useFetch<IntegrationSetting[]>('/api/integration-settings')
const { data: rampConfig, refresh: refreshRampConfig } = await useFetch<RampConfig>('/api/ramp-settings')
const { data: postmasterStatus, refresh: refreshPostmasterStatus } = await useFetch<OAuthStatus>('/api/oauth/google-postmaster/status')
const { data: sndsStatus, refresh: refreshSndsStatus } = await useFetch<OAuthStatus>('/api/oauth/microsoft-snds/status')

// --- Seed accounts ---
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
          <h3 class="text-sm font-semibold">Seed accounts</h3>
        </template>
        <div v-if="!seedAccounts?.length" class="text-sm text-muted">
          No seed accounts yet. Add Gmail Workspace and Outlook.com mailboxes you control to monitor inbox placement
          (separate spec, not wired up yet).
        </div>
        <ul v-else class="divide-y divide-default">
          <li v-for="a in seedAccounts" :key="a.id" class="py-2 flex items-center gap-3">
            <UBadge variant="subtle" color="neutral" size="sm">{{ providerLabel[a.provider] }}</UBadge>
            <span class="font-medium text-sm">{{ a.address }}</span>
            <span class="text-xs text-muted">{{ a.credentialsRef }}</span>
            <UBadge :color="a.hasSecret ? 'success' : 'warning'" variant="subtle" size="sm">
              {{ a.hasSecret ? 'secret configured' : 'no secret set' }}
            </UBadge>
            <div class="flex-1" />
            <UButton icon="i-lucide-trash-2" color="error" variant="ghost" size="xs" @click="removeSeedAccount(a.id)" />
          </li>
        </ul>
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
