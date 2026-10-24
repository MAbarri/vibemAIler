<script setup lang="ts">
import { z } from 'zod'
import type { FormSubmitEvent } from '@nuxt/ui'

interface DnsConfigTarget {
  id: number
  domain: string
  dkimSelectors: string[]
}

interface DnsCheckRun {
  id: number
  target: string
  checkType: 'spf' | 'dkim' | 'dmarc' | 'ptr'
  status: 'pass' | 'warn' | 'fail'
  recordValue: string | null
  detail: string | null
  checkedAt: string
}

const { data: configs, refresh: refreshConfigs } = await useFetch<DnsConfigTarget[]>('/api/dns-health/config')
const { data: history, refresh: refreshHistory, pending: historyPending } = await useFetch<DnsCheckRun[]>('/api/dns-health/history')

const toast = useToast()
const running = ref(false)

async function runChecks() {
  running.value = true
  try {
    const res = await $fetch<{ results: unknown[]; message?: string }>('/api/dns-health/run', { method: 'POST' })
    if (res.message) {
      toast.add({ title: res.message, color: 'warning' })
    } else {
      toast.add({ title: `Ran ${res.results.length} checks`, color: 'success' })
    }
    await refreshHistory()
  } catch (err: any) {
    toast.add({ title: 'Check run failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    running.value = false
  }
}

// Latest result per (target, checkType), derived from history so the
// summary grid always reflects the most recent run without a separate query.
const latestByKey = computed(() => {
  const map = new Map<string, DnsCheckRun>()
  for (const run of history.value ?? []) {
    const key = `${run.target}::${run.checkType}`
    const existing = map.get(key)
    if (!existing || new Date(run.checkedAt) > new Date(existing.checkedAt)) {
      map.set(key, run)
    }
  }
  return [...map.values()].sort((a, b) => a.target.localeCompare(b.target))
})

const statusColor: Record<string, 'success' | 'warning' | 'error'> = {
  pass: 'success',
  warn: 'warning',
  fail: 'error',
}

// --- Add domain modal ---
const addOpen = ref(false)
const adding = ref(false)

const schema = z.object({
  domain: z.string().min(1, 'Domain is required'),
  dkimSelectors: z.array(z.string().min(1)).min(1, 'At least one selector is required'),
})
type Schema = z.output<typeof schema>

const state = reactive<Partial<Schema>>({ domain: '', dkimSelectors: [] })

async function onSubmit(event: FormSubmitEvent<Schema>) {
  adding.value = true
  try {
    await $fetch('/api/dns-health/config', { method: 'POST', body: event.data })
    toast.add({ title: 'Domain added', color: 'success' })
    addOpen.value = false
    state.domain = ''
    state.dkimSelectors = []
    await refreshConfigs()
  } catch (err: any) {
    toast.add({ title: 'Failed to add domain', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    adding.value = false
  }
}

async function removeConfig(id: number) {
  await $fetch(`/api/dns-health/config/${id}`, { method: 'DELETE' })
  await refreshConfigs()
}
</script>

<template>
  <UDashboardPanel id="dns-health">
    <template #header>
      <UDashboardNavbar title="DNS & Authentication Health">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton icon="i-lucide-plus" label="Add domain" color="neutral" variant="outline" @click="addOpen = true" />
          <UButton icon="i-lucide-play" label="Run checks now" :loading="running" @click="runChecks" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Configured domains</h3>
        </template>
        <div v-if="!configs?.length" class="text-sm text-muted">
          No domains configured yet. Add the sending subdomain and its DKIM selector(s) to start checking SPF/DKIM/DMARC.
          PTR checks run automatically for every active IP (using its configured hostname).
        </div>
        <ul v-else class="divide-y divide-default">
          <li v-for="c in configs" :key="c.id" class="py-2 flex items-center gap-3">
            <span class="font-medium">{{ c.domain }}</span>
            <UBadge v-for="s in c.dkimSelectors" :key="s" variant="subtle" color="neutral">{{ s }}</UBadge>
            <div class="flex-1" />
            <UButton icon="i-lucide-trash-2" color="error" variant="ghost" size="xs" @click="removeConfig(c.id)" />
          </li>
        </ul>
      </UCard>

      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Latest status</h3>
        </template>
        <div v-if="!latestByKey.length" class="text-sm text-muted">
          No checks run yet. Configure a domain above (or add IPs in the IP Pool) and click "Run checks now".
        </div>
        <ul v-else class="divide-y divide-default">
          <li v-for="r in latestByKey" :key="`${r.target}-${r.checkType}`" class="py-2 flex items-start gap-3">
            <UBadge :color="statusColor[r.status]" variant="subtle" size="sm" class="uppercase">{{ r.checkType }}</UBadge>
            <UBadge :color="statusColor[r.status]" variant="subtle" size="sm">{{ r.status }}</UBadge>
            <div class="flex-1">
              <p class="text-sm font-medium">{{ r.target }}</p>
              <p class="text-sm text-muted">{{ r.detail }}</p>
              <p v-if="r.recordValue" class="text-xs font-mono text-muted break-all">{{ r.recordValue }}</p>
            </div>
          </li>
        </ul>
      </UCard>

      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Check history</h3>
        </template>
        <div v-if="historyPending" class="text-sm text-muted">Loading...</div>
        <div v-else-if="!history?.length" class="text-sm text-muted">No checks run yet.</div>
        <ul v-else class="divide-y divide-default">
          <li v-for="r in history" :key="r.id" class="py-2 flex items-center gap-3 text-sm">
            <UBadge :color="statusColor[r.status]" variant="subtle" size="sm" class="uppercase">{{ r.checkType }}</UBadge>
            <span class="flex-1">{{ r.target }}</span>
            <span class="text-xs text-muted">{{ formatDateTime(r.checkedAt) }}</span>
          </li>
        </ul>
      </UCard>

      <UModal v-model:open="addOpen" title="Add domain" description="SPF/DKIM/DMARC will be checked for this domain.">
        <template #body>
          <UForm :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
            <UFormField label="Domain" name="domain" required>
              <UInput v-model="state.domain" placeholder="bulk.clientdomain.com" class="w-full" />
            </UFormField>
            <UFormField label="DKIM selector(s)" name="dkimSelectors" required description="Press enter to add each one">
              <UInputTags v-model="state.dkimSelectors" placeholder="pmta1" class="w-full" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="addOpen = false" />
              <UButton type="submit" label="Add domain" :loading="adding" />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
