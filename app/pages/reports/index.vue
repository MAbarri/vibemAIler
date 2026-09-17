<script setup lang="ts">
const toast = useToast()

const tabs = [
  { label: 'Earnings', value: 'earnings' },
  { label: 'Conversions', value: 'conversions' },
  { label: 'Clicks', value: 'clicks' },
  { label: 'Subid', value: 'subid' },
  { label: 'Landing pages', value: 'landingPages' },
  { label: 'Reversals', value: 'reversals' },
  { label: 'Referrals', value: 'referrals' }
]
const activeTab = ref('earnings')

const startDate = ref('')
const endDate = ref('')

const rows = ref<Record<string, unknown>[]>([])
const totals = ref<Record<string, unknown> | null>(null)
const loading = ref(false)
const loaded = ref(false)

const endpointByTab: Record<string, string> = {
  earnings: '/api/reports/earnings',
  conversions: '/api/reports/conversions',
  clicks: '/api/reports/clicks',
  subid: '/api/reports/subid',
  landingPages: '/api/reports/landingPages',
  reversals: '/api/reports/reversals',
  referrals: '/api/reports/referrals'
}

async function load() {
  loading.value = true
  totals.value = null
  try {
    const res = await $fetch<{ report: Record<string, unknown>[], totals?: Record<string, unknown> }>(endpointByTab[activeTab.value]!, {
      query: {
        startDate: startDate.value || undefined,
        endDate: endDate.value || undefined
      }
    })
    rows.value = res.report || []
    totals.value = res.totals || null
    loaded.value = true
  } catch (err: any) {
    toast.add({ title: 'Could not load report', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    loading.value = false
  }
}

watch(activeTab, () => {
  loaded.value = false
  rows.value = []
  totals.value = null
})

// ---------- Account balance (separate — needs a year, not a date range) ----------

const balanceYear = ref(new Date().getFullYear())
const balanceRows = ref<Record<string, unknown>[]>([])
const balanceLoading = ref(false)
const balanceLoaded = ref(false)
async function loadBalance() {
  balanceLoading.value = true
  try {
    const res = await $fetch<{ transactions?: Record<string, unknown>[] } & Record<string, unknown>>(`/api/reports/accountBalance/${balanceYear.value}`)
    // Shape isn't fully documented beyond `success` — fall back to whatever
    // array-valued field is present.
    const arrayField = Object.values(res).find(v => Array.isArray(v)) as Record<string, unknown>[] | undefined
    balanceRows.value = arrayField || []
    balanceLoaded.value = true
  } catch (err: any) {
    toast.add({ title: 'Could not load account balance', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    balanceLoading.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <h1 class="text-2xl font-semibold">
      MaxBounty Reports
    </h1>

    <UCard>
      <div class="flex flex-col gap-4">
        <UTabs
          v-model="activeTab"
          :items="tabs"
        />

        <div class="flex flex-wrap items-end gap-3">
          <UFormField
            v-if="activeTab !== 'referrals'"
            label="Start date"
          >
            <UInput
              v-model="startDate"
              type="date"
            />
          </UFormField>
          <UFormField
            v-if="activeTab !== 'referrals'"
            label="End date"
          >
            <UInput
              v-model="endDate"
              type="date"
            />
          </UFormField>
          <UButton
            icon="i-lucide-bar-chart-3"
            :loading="loading"
            @click="load"
          >
            Load
          </UButton>
        </div>

        <div
          v-if="totals"
          class="flex flex-wrap gap-4 rounded-lg border border-default bg-elevated/50 px-4 py-3"
        >
          <div
            v-for="(value, key) in totals"
            :key="key"
            class="flex flex-col"
          >
            <span class="text-xs text-muted uppercase">{{ key }}</span>
            <span class="font-medium">{{ value }}</span>
          </div>
        </div>

        <ReportTable
          v-if="loaded"
          :rows="rows"
        />
      </div>
    </UCard>

    <UCard>
      <template #header>
        <span class="font-medium">Account balance</span>
      </template>
      <div class="flex flex-col gap-4">
        <div class="flex items-end gap-3">
          <UFormField label="Year">
            <UInput
              v-model.number="balanceYear"
              type="number"
              class="w-32"
            />
          </UFormField>
          <UButton
            icon="i-lucide-wallet"
            :loading="balanceLoading"
            @click="loadBalance"
          >
            Load
          </UButton>
        </div>
        <ReportTable
          v-if="balanceLoaded"
          :rows="balanceRows"
        />
      </div>
    </UCard>
  </div>
</template>
