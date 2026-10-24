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

const toast = useToast()

const { data: seedAccounts, refresh: refreshSeedAccounts } = await useFetch<SeedAccount[]>('/api/seed-accounts')
const { data: settings, refresh: refreshSettings } = await useFetch<IntegrationSetting[]>('/api/integration-settings')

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

// --- Integration settings ---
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
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold">Seed accounts</h3>
            <UButton icon="i-lucide-plus" label="Add seed account" size="xs" color="neutral" variant="outline" @click="addSeedOpen = true" />
          </div>
        </template>
        <div v-if="!seedAccounts?.length" class="text-sm text-muted">
          No seed accounts yet. Add Gmail Workspace and Outlook.com mailboxes you control to monitor inbox placement
          (IP_WARMUP_PLAN.md section 9).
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
          <h3 class="text-sm font-semibold">Integrations</h3>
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
              <UTextarea
                v-if="s.key === 'google_postmaster_service_account'"
                v-model="settingInputs[s.key]"
                :placeholder="s.configured ? '•••••••• (set - paste a new value to replace)' : 'Paste service account JSON'"
                :rows="3"
                class="w-full font-mono text-xs"
              />
              <UInput
                v-else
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
