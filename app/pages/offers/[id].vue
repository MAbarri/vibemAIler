<script setup lang="ts">
interface OfferDetail {
  id: number
  campaignId: number
  name: string
  status: string
  defaultRate: number | null
  rateType: string | null
  thumbnail: string | null
  highlight: string | null
  bookmarked: boolean
  description: string | null
  keywords: string | null
  trackingType: string | null
  epc: number | null
  geoFiltering: boolean | null
  osFiltering: boolean | null
  desktopTraffic: boolean | null
  mobileTraffic: boolean | null
  affiliateCampaignStatus: string | null
  landingPageSample: string | null
  dailyCap: string | null
  expiryDate: string | null
  allowedCountries: string[] | null
  allowedTrafficTypes: Record<string, string> | null
  commission: { name?: string, rate?: number, rate_type?: string, description?: string, conversion_type?: string } | null
  lastSyncedAt: string | null
  lastDetailFetchAt: string | null
}

const route = useRoute()
const id = computed(() => Number(route.params.id))
const toast = useToast()

const { data: offer, refresh } = await useFetch<OfferDetail>(() => `/api/offers/${id.value}`)

const statusColor: Record<string, string> = {
  Active: 'success',
  Paused: 'warning',
  Expired: 'error'
}

// ---------- Refresh details from MaxBounty ----------

const refreshing = ref(false)
async function refreshDetails() {
  refreshing.value = true
  try {
    await $fetch(`/api/offers/${id.value}/refresh`, { method: 'POST' })
    toast.add({ title: 'Offer details refreshed', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Refresh failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    refreshing.value = false
  }
}

// ---------- Bookmark ----------

const bookmarking = ref(false)
async function toggleBookmark() {
  if (!offer.value) return
  bookmarking.value = true
  try {
    await $fetch(`/api/offers/${id.value}/${offer.value.bookmarked ? 'unbookmark' : 'bookmark'}`, { method: 'POST' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    bookmarking.value = false
  }
}

// ---------- Tracking link ----------

const linkForm = reactive({ creativeId: '', sub1: '', sub2: '', sub3: '', sub4: '', sub5: '' })
const trackingLink = ref('')
const linkLoading = ref(false)
async function getLink() {
  linkLoading.value = true
  trackingLink.value = ''
  try {
    const res = await $fetch<{ link: string }>(`/api/offers/${id.value}/tracking-link`, {
      method: 'POST',
      body: {
        creativeId: linkForm.creativeId ? Number(linkForm.creativeId) : undefined,
        sub1: linkForm.sub1 || undefined,
        sub2: linkForm.sub2 || undefined,
        sub3: linkForm.sub3 || undefined,
        sub4: linkForm.sub4 || undefined,
        sub5: linkForm.sub5 || undefined
      }
    })
    trackingLink.value = res.link
  } catch (err: any) {
    toast.add({ title: 'Could not get tracking link', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    linkLoading.value = false
  }
}

async function copyLink() {
  if (!trackingLink.value) return
  await navigator.clipboard.writeText(trackingLink.value)
  toast.add({ title: 'Copied to clipboard', color: 'success' })
}

// ---------- Performance ----------

const perfStartDate = ref('')
const perfEndDate = ref('')
const perfRows = ref<Record<string, unknown>[]>([])
const perfLoading = ref(false)
const perfLoaded = ref(false)
async function loadPerformance() {
  perfLoading.value = true
  try {
    const res = await $fetch<{ report: Record<string, unknown>[] }>('/api/reports/conversions', {
      query: {
        oid: offer.value?.campaignId,
        startDate: perfStartDate.value || undefined,
        endDate: perfEndDate.value || undefined
      }
    })
    perfRows.value = res.report || []
    perfLoaded.value = true
  } catch (err: any) {
    toast.add({ title: 'Could not load performance', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    perfLoading.value = false
  }
}
</script>

<template>
  <div
    v-if="offer"
    class="flex flex-col gap-6"
  >
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-3">
        <img
          v-if="offer.thumbnail"
          :src="offer.thumbnail"
          class="size-12 rounded object-cover"
          alt=""
        >
        <div>
          <h1 class="text-2xl font-semibold">
            {{ offer.name }}
          </h1>
          <div class="flex items-center gap-2 mt-1">
            <UBadge
              :color="(statusColor[offer.status] as any) || 'neutral'"
              variant="subtle"
              size="sm"
            >
              {{ offer.status }}
            </UBadge>
            <span class="text-sm text-muted">Campaign #{{ offer.campaignId }}</span>
            <span
              v-if="offer.defaultRate != null"
              class="text-sm text-muted"
            >· {{ offer.defaultRate }} {{ offer.rateType }}</span>
          </div>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <UButton
          icon="i-lucide-star"
          :color="offer.bookmarked ? 'warning' : 'neutral'"
          variant="soft"
          :loading="bookmarking"
          @click="toggleBookmark"
        >
          {{ offer.bookmarked ? 'Bookmarked' : 'Bookmark' }}
        </UButton>
        <UButton
          icon="i-lucide-refresh-cw"
          variant="soft"
          color="neutral"
          :loading="refreshing"
          @click="refreshDetails"
        >
          Refresh details
        </UButton>
      </div>
    </div>

    <UCard v-if="!offer.lastDetailFetchAt">
      <p class="text-sm text-muted">
        Full details (description, targeting, commission, dayparting) haven't been fetched yet —
        click "Refresh details" above to pull them from MaxBounty.
      </p>
    </UCard>

    <div
      v-else
      class="grid grid-cols-1 lg:grid-cols-2 gap-6"
    >
      <UCard>
        <template #header>
          <span class="font-medium">Details</span>
        </template>
        <div class="flex flex-col gap-3 text-sm">
          <p
            v-if="offer.description"
            class="text-muted"
          >
            {{ offer.description }}
          </p>
          <div
            v-if="offer.keywords"
            class="flex flex-wrap gap-1"
          >
            <UBadge
              v-for="kw in offer.keywords.split(',').map(k => k.trim()).filter(Boolean)"
              :key="kw"
              variant="subtle"
              color="neutral"
              size="sm"
            >
              {{ kw }}
            </UBadge>
          </div>
          <dl class="grid grid-cols-2 gap-x-4 gap-y-2">
            <dt class="text-muted">
              Affiliate status
            </dt>
            <dd>{{ offer.affiliateCampaignStatus || '—' }}</dd>
            <dt class="text-muted">
              Tracking type
            </dt>
            <dd>{{ offer.trackingType || '—' }}</dd>
            <dt class="text-muted">
              EPC
            </dt>
            <dd>{{ offer.epc ?? '—' }}</dd>
            <dt class="text-muted">
              Daily cap
            </dt>
            <dd>{{ offer.dailyCap || '—' }}</dd>
            <dt class="text-muted">
              Expiry
            </dt>
            <dd>{{ offer.expiryDate || '—' }}</dd>
            <dt class="text-muted">
              Desktop / mobile
            </dt>
            <dd>{{ offer.desktopTraffic ? 'Yes' : 'No' }} / {{ offer.mobileTraffic ? 'Yes' : 'No' }}</dd>
            <dt class="text-muted">
              Geo / OS filtered
            </dt>
            <dd>{{ offer.geoFiltering ? 'Yes' : 'No' }} / {{ offer.osFiltering ? 'Yes' : 'No' }}</dd>
          </dl>
          <div
            v-if="offer.allowedCountries?.length"
            class="flex flex-wrap gap-1"
          >
            <UBadge
              v-for="c in offer.allowedCountries"
              :key="c"
              size="sm"
              variant="outline"
              color="neutral"
            >
              {{ c }}
            </UBadge>
          </div>
          <a
            v-if="offer.landingPageSample"
            :href="offer.landingPageSample"
            target="_blank"
            rel="noopener"
            class="text-primary hover:underline"
          >
            View landing page sample →
          </a>
        </div>
      </UCard>

      <UCard>
        <template #header>
          <span class="font-medium">Commission</span>
        </template>
        <dl
          v-if="offer.commission"
          class="grid grid-cols-2 gap-x-4 gap-y-2 text-sm"
        >
          <dt class="text-muted">
            Name
          </dt>
          <dd>{{ offer.commission.name || '—' }}</dd>
          <dt class="text-muted">
            Rate
          </dt>
          <dd>{{ offer.commission.rate ?? '—' }} ({{ offer.commission.rate_type || '—' }})</dd>
          <dt class="text-muted">
            Conversion type
          </dt>
          <dd>{{ offer.commission.conversion_type || '—' }}</dd>
          <dt class="text-muted">
            Description
          </dt>
          <dd class="col-span-2 text-muted">
            {{ offer.commission.description || '—' }}
          </dd>
        </dl>
      </UCard>
    </div>

    <UCard>
      <template #header>
        <span class="font-medium">Get tracking link</span>
      </template>
      <div class="flex flex-col gap-4">
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <UFormField label="Creative ID">
            <UInput
              v-model="linkForm.creativeId"
              class="w-full"
              placeholder="optional"
            />
          </UFormField>
          <UFormField
            v-for="n in [1, 2, 3, 4, 5]"
            :key="n"
            :label="`Sub${n}`"
          >
            <UInput
              v-model="(linkForm as any)[`sub${n}`]"
              class="w-full"
              placeholder="optional"
            />
          </UFormField>
        </div>
        <UButton
          class="self-start"
          icon="i-lucide-link"
          :loading="linkLoading"
          @click="getLink"
        >
          Get tracking link
        </UButton>
        <div
          v-if="trackingLink"
          class="flex items-center gap-2 rounded-lg border border-default bg-elevated/50 px-3 py-2"
        >
          <span class="text-sm font-mono truncate">{{ trackingLink }}</span>
          <UButton
            icon="i-lucide-copy"
            size="xs"
            variant="ghost"
            color="neutral"
            class="ml-auto shrink-0"
            @click="copyLink"
          />
        </div>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <div class="flex items-center justify-between">
          <span class="font-medium">Performance (conversions)</span>
        </div>
      </template>
      <div class="flex flex-col gap-4">
        <div class="flex flex-wrap items-end gap-3">
          <UFormField label="Start date">
            <UInput
              v-model="perfStartDate"
              type="date"
            />
          </UFormField>
          <UFormField label="End date">
            <UInput
              v-model="perfEndDate"
              type="date"
            />
          </UFormField>
          <UButton
            icon="i-lucide-bar-chart-3"
            :loading="perfLoading"
            @click="loadPerformance"
          >
            Load
          </UButton>
        </div>
        <ReportTable
          v-if="perfLoaded"
          :rows="perfRows"
        />
      </div>
    </UCard>
  </div>
</template>
