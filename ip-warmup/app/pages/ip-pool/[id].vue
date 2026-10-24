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

interface WarmupState {
  id: number
  date: string
  ispGroup: 'gmail' | 'outlook' | 'other'
  targetVolume: number
  sentVolume: number
  status: string
}

interface BounceEvent {
  id: string
  bounceType: string
  smtpCode: string | null
  reason: string | null
  occurredAt: string
}

interface ComplaintEvent {
  id: string
  source: string
  occurredAt: string
}

interface EngineDecision {
  id: string
  action: string
  reasons: string[]
  manual: boolean
  previousWarmupDay: number
  nextWarmupDay: number
  createdAt: string
}

interface DetailResponse {
  ip: {
    id: number
    ipAddress: string
    hostname: string
    cohort: number
    status: string
    warmupDay: number
    createdAt: string
  }
  warmupStates: WarmupState[]
  bounceEvents: BounceEvent[]
  complaintEvents: ComplaintEvent[]
  engineDecisions: EngineDecision[]
  metrics: {
    complaintRate: number
    hardBounceRate: number
    softBounceRate: number
    spamtrapHits: number
    blacklistHit: boolean
  }
}

const route = useRoute()
const id = route.params.id as string

const { data, pending, refresh } = await useFetch<DetailResponse>(`/api/ip-pool/${id}`)

const toast = useToast()
const actionLoading = ref<string | null>(null)

async function runAction(action: string) {
  actionLoading.value = action
  try {
    await $fetch(`/api/ip-pool/${id}/actions`, { method: 'POST', body: { action } })
    toast.add({ title: `Action applied: ${action}`, color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Action failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    actionLoading.value = null
  }
}

async function planNextDayNow() {
  actionLoading.value = 'plan-next-day'
  try {
    await $fetch(`/api/ip-pool/${id}/plan-next-day`, { method: 'POST' })
    toast.add({ title: 'Scheduler run complete', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Scheduler run failed', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    actionLoading.value = null
  }
}

const volumeChartData = computed(() => {
  const byDate = new Map<string, { target: number; sent: number }>()
  for (const s of data.value?.warmupStates ?? []) {
    const key = new Date(s.date).toISOString().slice(0, 10)
    const existing = byDate.get(key) ?? { target: 0, sent: 0 }
    existing.target += s.targetVolume
    existing.sent += s.sentVolume
    byDate.set(key, existing)
  }
  const labels = [...byDate.keys()].sort()
  return {
    labels,
    datasets: [
      { label: 'Target', data: labels.map((l) => byDate.get(l)!.target), borderColor: '#60a5fa', tension: 0.3 },
      { label: 'Sent', data: labels.map((l) => byDate.get(l)!.sent), borderColor: '#34d399', tension: 0.3 },
    ],
  }
})

const chartOptions = { responsive: true, maintainAspectRatio: false }

const actionColor: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
  advance: 'success',
  freeze: 'warning',
  rollback_50: 'error',
  pause: 'error',
}
</script>

<template>
  <UDashboardPanel :id="`ip-${id}`">
    <template #header>
      <UDashboardNavbar :title="data?.ip ? `${data.ip.ipAddress} (${data.ip.hostname})` : 'IP detail'">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton icon="i-lucide-arrow-left" color="neutral" variant="outline" label="Back" to="/ip-pool" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="pending">Loading...</div>

      <template v-else-if="data">
        <div class="flex flex-wrap items-center gap-2">
          <UBadge variant="subtle" color="neutral" size="sm">Cohort {{ data.ip.cohort }}</UBadge>
          <UBadge variant="subtle" color="neutral" size="sm">Day {{ data.ip.warmupDay }}</UBadge>
          <UBadge variant="subtle" size="sm" :color="data.ip.status === 'paused' ? 'error' : 'success'">{{ data.ip.status }}</UBadge>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <UButton size="xs" color="neutral" variant="outline" label="Plan next day" :loading="actionLoading === 'plan-next-day'" @click="planNextDayNow" />
          <UButton size="xs" color="warning" variant="outline" label="Freeze" :loading="actionLoading === 'freeze'" @click="runAction('freeze')" />
          <UButton size="xs" color="error" variant="outline" label="Rollback 50%" :loading="actionLoading === 'rollback_50'" @click="runAction('rollback_50')" />
          <UButton size="xs" color="success" variant="outline" label="Force advance" :loading="actionLoading === 'force_advance'" @click="runAction('force_advance')" />
          <UButton
            v-if="data.ip.status !== 'paused'"
            size="xs"
            color="error"
            label="Pause"
            :loading="actionLoading === 'pause'"
            @click="runAction('pause')"
          />
          <UButton v-else size="xs" color="success" label="Resume" :loading="actionLoading === 'resume'" @click="runAction('resume')" />
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <UCard>
            <p class="text-xs text-muted">Complaint rate (24h)</p>
            <p class="text-xl font-semibold">{{ (data.metrics.complaintRate * 100).toFixed(3) }}%</p>
          </UCard>
          <UCard>
            <p class="text-xs text-muted">Hard bounce rate (24h)</p>
            <p class="text-xl font-semibold">{{ (data.metrics.hardBounceRate * 100).toFixed(2) }}%</p>
          </UCard>
          <UCard>
            <p class="text-xs text-muted">Soft bounce/deferral rate (24h)</p>
            <p class="text-xl font-semibold">{{ (data.metrics.softBounceRate * 100).toFixed(1) }}%</p>
          </UCard>
        </div>

        <UCard>
          <template #header><h3 class="text-sm font-semibold">Target vs. sent volume</h3></template>
          <div class="h-56">
            <Line :data="volumeChartData" :options="chartOptions" />
          </div>
        </UCard>

        <UCard>
          <template #header><h3 class="text-sm font-semibold">Decision history</h3></template>
          <div v-if="!data.engineDecisions.length" class="text-sm text-muted">No decisions recorded yet.</div>
          <ul v-else class="divide-y divide-default">
            <li v-for="d in data.engineDecisions" :key="d.id" class="py-2 flex items-start gap-3">
              <UBadge :color="actionColor[d.action] ?? 'neutral'" variant="subtle" size="sm">{{ d.action }}</UBadge>
              <div class="flex-1">
                <p class="text-sm">
                  Day {{ d.previousWarmupDay }} → {{ d.nextWarmupDay }}
                  <span v-if="d.manual" class="text-xs text-muted">· manual override</span>
                </p>
                <p class="text-sm text-muted">{{ d.reasons.join('; ') }}</p>
                <p class="text-xs text-muted">{{ formatDateTime(d.createdAt) }}</p>
              </div>
            </li>
          </ul>
        </UCard>

        <UCard>
          <template #header><h3 class="text-sm font-semibold">Recent bounce events</h3></template>
          <div v-if="!data.bounceEvents.length" class="text-sm text-muted">None in the last 30 days.</div>
          <ul v-else class="divide-y divide-default text-sm">
            <li v-for="b in data.bounceEvents" :key="b.id" class="py-2 flex items-center gap-3">
              <UBadge variant="subtle" color="neutral" size="sm">{{ b.bounceType }}</UBadge>
              <span class="text-muted">{{ b.smtpCode }}</span>
              <span class="flex-1">{{ b.reason }}</span>
              <span class="text-xs text-muted">{{ formatDateTime(b.occurredAt) }}</span>
            </li>
          </ul>
        </UCard>
      </template>
    </template>
  </UDashboardPanel>
</template>
