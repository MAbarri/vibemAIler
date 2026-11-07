<script setup lang="ts">
import { Line } from 'vue-chartjs'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend)

interface DashboardSummary {
  totalIps: number
  statusCounts: Record<string, number>
  targetToday: number
  sentToday: number
  goalPerDay: number
  progressToGoal: number
  recentAlerts: Array<{
    id: string
    action: string
    reasons: string[]
    manual: boolean
    createdAt: string
    ip: { ipAddress: string; hostname: string }
  }>
}

interface SendingHistory {
  range: string
  bucketUnit: 'hour' | 'day'
  labels: string[]
  sent: number[]
  inbox: number[]
  spam: number[]
}

interface IpOption {
  id: number
  ipAddress: string
  hostname: string
}

const { data: summary, pending, refresh } = await useFetch<DashboardSummary>('/api/dashboard/summary')
const { data: ips } = await useFetch<IpOption[]>('/api/ip-pool')

const actionColor: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
  advance: 'success',
  freeze: 'warning',
  rollback_50: 'error',
  pause: 'error',
}

function formatNumber(n: number) {
  return new Intl.NumberFormat('en-US').format(n)
}

// ---------- Sending history chart ----------
const rangeOptions = [
  { label: '1D', value: '1d' },
  { label: '3D', value: '3d' },
  { label: '1W', value: '7d' },
  { label: '1M', value: '30d' },
  { label: 'All', value: 'all' },
]
const selectedRange = ref('7d')
const selectedIpId = ref<number | null>(null)

const ipFilterItems = computed(() => [
  { label: 'All IPs', value: null },
  ...(ips.value ?? []).map((ip) => ({ label: `${ip.hostname} (${ip.ipAddress})`, value: ip.id })),
])

const {
  data: sendingHistory,
  pending: historyPending,
  refresh: refreshHistory,
} = await useFetch<SendingHistory>('/api/dashboard/sending-history', {
  query: computed(() => ({ range: selectedRange.value, ipId: selectedIpId.value ?? undefined })),
})

function formatBucketLabel(iso: string, unit: 'hour' | 'day'): string {
  const date = new Date(iso)
  return unit === 'hour'
    ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: 'UTC' }).format(date)
    : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date)
}

const sendingHistoryChartData = computed(() => {
  const h = sendingHistory.value
  const labels = (h?.labels ?? []).map((l) => formatBucketLabel(l, h?.bucketUnit ?? 'day'))
  return {
    labels,
    datasets: [
      { label: 'Sent', data: h?.sent ?? [], borderColor: '#60a5fa', tension: 0.3 },
      { label: 'Inbox', data: h?.inbox ?? [], borderColor: '#34d399', tension: 0.3 },
      { label: 'Spam', data: h?.spam ?? [], borderColor: '#f87171', tension: 0.3 },
    ],
  }
})

const sendingHistoryChartOptions = { responsive: true, maintainAspectRatio: false }
</script>

<template>
  <UDashboardPanel id="dashboard">
    <template #header>
      <UDashboardNavbar title="Dashboard">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <UButton icon="i-lucide-refresh-cw" color="neutral" variant="ghost" :loading="pending" @click="refresh()" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <UCard>
          <p class="text-xs text-muted">Active IPs</p>
          <p class="text-xl font-semibold">{{ summary?.totalIps ?? '-' }}</p>
        </UCard>
        <UCard>
          <p class="text-xs text-muted">Target volume today</p>
          <p class="text-xl font-semibold">{{ formatNumber(summary?.targetToday ?? 0) }}</p>
        </UCard>
        <UCard>
          <p class="text-xs text-muted">Sent today</p>
          <p class="text-xl font-semibold">{{ formatNumber(summary?.sentToday ?? 0) }}</p>
        </UCard>
        <UCard>
          <p class="text-xs text-muted">Status breakdown</p>
          <div class="flex flex-wrap gap-1 mt-1">
            <UBadge
              v-for="(count, status) in summary?.statusCounts"
              :key="status"
              :label="`${status}: ${count}`"
              variant="subtle"
              color="neutral"
              size="sm"
            />
            <span v-if="!summary?.statusCounts || Object.keys(summary.statusCounts).length === 0" class="text-sm text-muted">
              No IPs yet
            </span>
          </div>
        </UCard>
      </div>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold">Progress toward 1,000,000/day</h3>
            <span class="text-xs text-muted">
              {{ formatNumber(summary?.targetToday ?? 0) }} / {{ formatNumber(summary?.goalPerDay ?? 1_000_000) }}
            </span>
          </div>
        </template>
        <UProgress :model-value="Math.min((summary?.progressToGoal ?? 0) * 100, 100)" />
      </UCard>

      <UCard>
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-semibold">Sending history</h3>
            <div class="flex items-center gap-2">
              <USelect
                v-model="selectedIpId"
                :items="ipFilterItems"
                value-key="value"
                class="w-48"
              />
              <UButtonGroup>
                <UButton
                  v-for="opt in rangeOptions"
                  :key="opt.value"
                  :label="opt.label"
                  size="xs"
                  :color="selectedRange === opt.value ? 'primary' : 'neutral'"
                  :variant="selectedRange === opt.value ? 'solid' : 'outline'"
                  @click="selectedRange = opt.value"
                />
              </UButtonGroup>
            </div>
          </div>
        </template>

        <div class="h-64">
          <Line v-if="!historyPending" :data="sendingHistoryChartData" :options="sendingHistoryChartOptions" />
        </div>
        <p class="text-xs text-muted mt-2">
          Inbox/Spam only reflect sends to seed accounts (the only mailboxes with IMAP visibility into placement) -
          once a real subscriber list is the majority of volume, Sent will run well ahead of Inbox + Spam for the
          same period. That's expected, not missing data.
        </p>
      </UCard>

      <UCard>
        <template #header>
          <h3 class="text-sm font-semibold">Alerts & decisions</h3>
        </template>

        <div v-if="!summary?.recentAlerts?.length" class="text-sm text-muted">
          No freezes, rollbacks, or pauses yet. Everything's advancing normally.
        </div>

        <ul v-else class="divide-y divide-default">
          <li v-for="alert in summary.recentAlerts" :key="alert.id" class="py-2 flex items-start gap-3">
            <UBadge :color="actionColor[alert.action] ?? 'neutral'" variant="subtle" size="sm">
              {{ alert.action }}
            </UBadge>
            <div class="flex-1">
              <p class="text-sm font-medium">
                {{ alert.ip.hostname }} ({{ alert.ip.ipAddress }})
                <span v-if="alert.manual" class="text-xs text-muted">· manual override</span>
              </p>
              <p class="text-sm text-muted">{{ alert.reasons.join('; ') }}</p>
              <p class="text-xs text-muted">{{ formatDateTime(alert.createdAt) }}</p>
            </div>
          </li>
        </ul>
      </UCard>
    </template>
  </UDashboardPanel>
</template>

