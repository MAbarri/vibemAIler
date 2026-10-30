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
    smtpHost: string | null
    smtpPort: number | null
    smtpUsername: string | null
    vmtaName: string | null
    smtpConfigured: boolean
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
    seedSpamPlacement: boolean
    seedSpamPlacementRepeated: boolean
  }
  placementStats: { inbox: number; spam: number; missing: number }
}

const route = useRoute()
const id = route.params.id as string

const { data, pending, refresh } = await useFetch<DetailResponse>(`/api/ip-pool/${id}`)

const toast = useToast()
const actionLoading = ref<string | null>(null)

// --- SMTP credentials form ---
const smtpHost = ref('')
const smtpPort = ref<number | null>(2525)
const smtpUsername = ref('')
const smtpPassword = ref('')
const vmtaName = ref('')
const savingSmtp = ref(false)

watchEffect(() => {
  if (!data.value) return
  smtpHost.value = data.value.ip.smtpHost ?? ''
  smtpPort.value = data.value.ip.smtpPort ?? 2525
  smtpUsername.value = data.value.ip.smtpUsername ?? ''
  vmtaName.value = data.value.ip.vmtaName ?? ''
})

async function saveSmtpCredentials() {
  savingSmtp.value = true
  try {
    const body: Record<string, unknown> = {
      smtpHost: smtpHost.value,
      smtpPort: smtpPort.value,
      smtpUsername: smtpUsername.value,
      vmtaName: vmtaName.value,
    }
    if (smtpPassword.value) body.smtpPassword = smtpPassword.value
    await $fetch(`/api/ip-pool/${id}`, { method: 'PATCH', body })
    toast.add({ title: 'SMTP credentials saved', color: 'success' })
    smtpPassword.value = ''
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to save', description: err?.data?.statusMessage ?? String(err), color: 'error' })
  } finally {
    savingSmtp.value = false
  }
}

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

const placementTotal = computed(() => {
  const p = data.value?.placementStats
  if (!p) return 0
  return p.inbox + p.spam + p.missing
})
const placementPct = computed(() => {
  const p = data.value?.placementStats
  const total = placementTotal.value
  if (!p || total === 0) return { inbox: 0, spam: 0, missing: 0 }
  return {
    inbox: (p.inbox / total) * 100,
    spam: (p.spam / total) * 100,
    missing: (p.missing / total) * 100,
  }
})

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
          <UBadge variant="subtle" size="sm" :color="data.ip.smtpConfigured ? 'success' : 'warning'">
            {{ data.ip.smtpConfigured ? 'SMTP configured' : 'SMTP not configured' }}
          </UBadge>
        </div>

        <UCard>
          <template #header><h3 class="text-sm font-semibold">PowerMTA SMTP credentials</h3></template>
          <p class="text-xs text-muted mb-3">
            The real SMTP login this IP's VirtualMTA sends through (server/lib/mailer.ts) - without these set, this IP
            is skipped by campaign dispatch even if it has remaining quota.
          </p>
          <div class="grid grid-cols-2 gap-3">
            <UFormField label="SMTP host">
              <UInput v-model="smtpHost" placeholder="80.87.206.93" class="w-full" />
            </UFormField>
            <UFormField label="SMTP port">
              <UInputNumber v-model="smtpPort" :min="1" :max="65535" class="w-full" />
            </UFormField>
            <UFormField label="SMTP username">
              <UInput v-model="smtpUsername" placeholder="ipwarmup-server1" class="w-full" />
            </UFormField>
            <UFormField label="SMTP password" description="Leave blank to keep the current password">
              <UInput v-model="smtpPassword" type="password" class="w-full" />
            </UFormField>
            <UFormField label="VirtualMTA name" description="Must match PowerMTA's vmta name exactly - used to attribute ingested bounce/delivery log rows back to this IP" class="col-span-2">
              <UInput v-model="vmtaName" placeholder="server1" class="w-full" />
            </UFormField>
          </div>
          <div class="flex justify-end mt-3">
            <UButton label="Save credentials" :loading="savingSmtp" @click="saveSmtpCredentials" />
          </div>
        </UCard>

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
          <template #header>
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-semibold">Seed inbox placement (30d)</h3>
              <UBadge v-if="data.metrics.seedSpamPlacementRepeated" color="error" variant="subtle" size="sm">repeated spam placement</UBadge>
              <UBadge v-else-if="data.metrics.seedSpamPlacement" color="warning" variant="subtle" size="sm">spam placement detected</UBadge>
            </div>
          </template>
          <div v-if="placementTotal === 0" class="text-sm text-muted">
            No placement checks recorded yet for this IP - add seed accounts in Settings and wait for the next probe +
            poll cycle (server/jobs/seed-probe.ts, server/jobs/seed-placement-poll.ts).
          </div>
          <template v-else>
            <div class="flex h-3 rounded-full overflow-hidden bg-elevated">
              <div class="bg-success" :style="{ width: `${placementPct.inbox}%` }" />
              <div class="bg-error" :style="{ width: `${placementPct.spam}%` }" />
              <div class="bg-neutral-400 dark:bg-neutral-600" :style="{ width: `${placementPct.missing}%` }" />
            </div>
            <div class="flex gap-4 mt-2 text-xs text-muted">
              <span><span class="inline-block w-2 h-2 rounded-full bg-success mr-1" />Inbox {{ data.placementStats.inbox }} ({{ placementPct.inbox.toFixed(0) }}%)</span>
              <span><span class="inline-block w-2 h-2 rounded-full bg-error mr-1" />Spam {{ data.placementStats.spam }} ({{ placementPct.spam.toFixed(0) }}%)</span>
              <span><span class="inline-block w-2 h-2 rounded-full bg-neutral-400 dark:bg-neutral-600 mr-1" />Missing {{ data.placementStats.missing }} ({{ placementPct.missing.toFixed(0) }}%)</span>
            </div>
          </template>
        </UCard>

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
