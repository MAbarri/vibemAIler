<script setup lang="ts">
import { h, resolveComponent } from 'vue'
import { z } from 'zod'
import type { TableColumn, FormSubmitEvent } from '@nuxt/ui'

interface WarmupState {
  id: number
  date: string
  ispGroup: 'gmail' | 'outlook' | 'other'
  targetVolume: number
  sentVolume: number
  status: string
}

interface EngineDecision {
  id: string
  action: string
  reasons: string[]
  createdAt: string
}

interface IpPoolEntry {
  id: number
  ipAddress: string
  hostname: string
  cohort: number
  status: string
  warmupDay: number
  warmupStates: WarmupState[]
  engineDecisions: EngineDecision[]
  smtpConfigured: boolean
}

const UButton = resolveComponent('UButton')
const UBadge = resolveComponent('UBadge')

const { data: ips, refresh, pending } = await useFetch<IpPoolEntry[]>('/api/ip-pool')

const statusColor: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
  warming: 'warning',
  steady_state: 'success',
  frozen: 'warning',
  paused: 'error',
  retired: 'neutral',
}

function todayTotal(ip: IpPoolEntry) {
  const target = ip.warmupStates.reduce((sum, s) => sum + s.targetVolume, 0)
  const sent = ip.warmupStates.reduce((sum, s) => sum + s.sentVolume, 0)
  return `${sent} / ${target}`
}

const columns: TableColumn<IpPoolEntry>[] = [
  { accessorKey: 'ipAddress', header: 'IP Address' },
  { accessorKey: 'hostname', header: 'Hostname' },
  { accessorKey: 'cohort', header: 'Cohort' },
  {
    accessorKey: 'status',
    header: 'Status',
    cell: ({ row }) =>
      h(UBadge, { variant: 'subtle', color: statusColor[row.original.status] ?? 'neutral' }, () =>
        row.original.status,
      ),
  },
  { accessorKey: 'warmupDay', header: 'Day' },
  {
    id: 'sendable',
    header: 'Sending',
    cell: ({ row }) =>
      h(UBadge, { variant: 'subtle', color: row.original.smtpConfigured ? 'success' : 'neutral', size: 'sm' }, () =>
        row.original.smtpConfigured ? 'SMTP configured' : 'Not configured',
      ),
  },
  {
    id: 'todayVolume',
    header: 'Sent / Target (today)',
    cell: ({ row }) => todayTotal(row.original),
  },
  {
    id: 'actions',
    header: '',
    meta: { class: { td: 'text-right' } },
    cell: ({ row }) =>
      h(UButton, {
        label: 'View',
        color: 'neutral',
        variant: 'outline',
        size: 'xs',
        to: `/ip-pool/${row.original.id}`,
      }),
  },
]

// --- Add IP modal ---
const addOpen = ref(false)
const adding = ref(false)

const schema = z.object({
  ipAddress: z.union([z.ipv4(), z.ipv6()], { message: 'Must be a valid IPv4/IPv6 address' }),
  hostname: z.string().min(1, 'Hostname is required'),
  cohort: z.coerce.number().int().min(0),
})
type Schema = z.output<typeof schema>

const state = reactive<Partial<Schema>>({
  ipAddress: '',
  hostname: '',
  cohort: 0,
})

const toast = useToast()

async function onSubmit(event: FormSubmitEvent<Schema>) {
  adding.value = true
  try {
    await $fetch('/api/ip-pool', { method: 'POST', body: event.data })
    toast.add({ title: 'IP added', color: 'success' })
    addOpen.value = false
    state.ipAddress = ''
    state.hostname = ''
    state.cohort = 0
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to add IP', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    adding.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="ip-pool">
    <template #header>
      <UDashboardNavbar title="IP Pool">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <UBadge v-if="ips" variant="subtle" color="neutral">{{ ips.length }} IPs</UBadge>
        </template>
        <template #right>
          <UButton icon="i-lucide-plus" label="Add IP" @click="addOpen = true" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UTable :data="ips ?? []" :columns="columns" :loading="pending" class="flex-1" />

      <UModal v-model:open="addOpen" title="Add IP to pool" description="Starts at warmup day 1 (500/day). Set SMTP credentials on the detail page afterward to make it able to actually send.">
        <template #body>
          <UForm :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
            <UFormField label="IP address" name="ipAddress" required>
              <UInput v-model="state.ipAddress" placeholder="203.0.113.10" class="w-full" />
            </UFormField>
            <UFormField label="Hostname (rDNS)" name="hostname" required>
              <UInput v-model="state.hostname" placeholder="mta1.bulk.clientdomain.com" class="w-full" />
            </UFormField>
            <UFormField label="Cohort" name="cohort" description="0 = Phase 1 proof of concept">
              <UInputNumber v-model="state.cohort" :min="0" class="w-full" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" label="Cancel" @click="addOpen = false" />
              <UButton type="submit" label="Add IP" :loading="adding" />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
