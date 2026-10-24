<script setup lang="ts">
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

const { data: summary, pending, refresh } = await useFetch<DashboardSummary>('/api/dashboard/summary')

const actionColor: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
  advance: 'success',
  freeze: 'warning',
  rollback_50: 'error',
  pause: 'error',
}

function formatNumber(n: number) {
  return new Intl.NumberFormat('en-US').format(n)
}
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
