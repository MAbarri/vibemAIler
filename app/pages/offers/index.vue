<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

interface OfferRow {
  id: number
  campaignId: number
  name: string
  status: string
  defaultRate: number | null
  rateType: string | null
  thumbnail: string | null
  highlight: string | null
  bookmarked: boolean
  lastSyncedAt: string | null
  updatedAt: string
}

const toast = useToast()

const listOptions = [
  { label: 'New', value: 'new' },
  { label: 'Popular', value: 'popular' },
  { label: 'Suggested', value: 'suggested' },
  { label: 'Top', value: 'top' },
  { label: 'Trending', value: 'trending' },
  { label: 'Recently viewed', value: 'recentlyViewed' },
  { label: 'Recently approved', value: 'recentlyApproved' },
  { label: 'Bookmarked', value: 'bookmarked' },
  { label: 'AM picks', value: 'amPicks' }
]

const selectedList = ref('top')
const search = ref('')
const bookmarkedOnly = ref(false)

const { data: offers, refresh } = await useFetch<OfferRow[]>('/api/offers', {
  query: computed(() => ({
    ...(search.value.trim() ? { search: search.value.trim() } : {}),
    ...(bookmarkedOnly.value ? { bookmarked: 'true' } : {})
  }))
})

const syncing = ref(false)
async function syncNow() {
  syncing.value = true
  try {
    const res = await $fetch<{ synced: number, list: string }>('/api/offers/sync', {
      method: 'POST',
      body: { list: selectedList.value, limit: 100 }
    })
    toast.add({ title: `Synced ${res.synced} offer${res.synced === 1 ? '' : 's'} from "${listOptions.find(l => l.value === res.list)?.label}"`, color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Sync failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    syncing.value = false
  }
}

const bookmarkBusy = reactive<Record<number, boolean>>({})
async function toggleBookmark(offer: OfferRow) {
  bookmarkBusy[offer.id] = true
  try {
    await $fetch(`/api/offers/${offer.id}/${offer.bookmarked ? 'unbookmark' : 'bookmark'}`, { method: 'POST' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    bookmarkBusy[offer.id] = false
  }
}

const statusColor: Record<string, string> = {
  Active: 'success',
  Paused: 'warning',
  Expired: 'error'
}

const columns: TableColumn<OfferRow>[] = [
  { id: 'bookmark', header: '' },
  { accessorKey: 'name', header: 'Offer' },
  { accessorKey: 'status', header: 'Status' },
  { id: 'rate', header: 'Rate' },
  { accessorKey: 'updatedAt', header: 'Updated' }
]
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <h1 class="text-2xl font-semibold">
        Offers
      </h1>
      <NuxtLink
        to="/reports"
        class="text-sm text-primary hover:underline"
      >
        View reports →
      </NuxtLink>
    </div>

    <p class="text-muted text-sm">
      MaxBounty affiliate offers, synced locally. Pick a list and hit "Sync now" to pull
      the latest from MaxBounty, then browse/search below.
    </p>

    <div class="flex flex-wrap items-center gap-3">
      <USelectMenu
        v-model="selectedList"
        :items="listOptions"
        value-key="value"
        class="w-48"
      />
      <UButton
        icon="i-lucide-refresh-cw"
        :loading="syncing"
        @click="syncNow"
      >
        Sync now
      </UButton>

      <UInput
        v-model="search"
        icon="i-lucide-search"
        placeholder="Search synced offers..."
        class="w-64 ml-auto"
      />
      <UCheckbox
        v-model="bookmarkedOnly"
        label="Bookmarked only"
      />
    </div>

    <UTable
      :data="offers || []"
      :columns="columns"
      class="border border-default rounded-lg"
    >
      <template #bookmark-cell="{ row }">
        <UButton
          icon="i-lucide-star"
          :color="row.original.bookmarked ? 'warning' : 'neutral'"
          variant="ghost"
          size="xs"
          :loading="bookmarkBusy[row.original.id]"
          @click="toggleBookmark(row.original)"
        />
      </template>
      <template #name-cell="{ row }">
        <div class="flex items-center gap-2">
          <img
            v-if="row.original.thumbnail"
            :src="row.original.thumbnail"
            class="size-8 rounded object-cover shrink-0"
            alt=""
          >
          <NuxtLink
            :to="`/offers/${row.original.id}`"
            class="font-medium text-primary hover:underline"
          >
            {{ row.original.name }}
          </NuxtLink>
        </div>
      </template>
      <template #status-cell="{ row }">
        <UBadge
          :color="(statusColor[row.original.status] as any) || 'neutral'"
          variant="subtle"
          size="sm"
        >
          {{ row.original.status }}
        </UBadge>
      </template>
      <template #rate-cell="{ row }">
        <span
          v-if="row.original.defaultRate != null"
          class="text-sm"
        >
          {{ row.original.defaultRate }} {{ row.original.rateType }}
        </span>
        <span
          v-else
          class="text-sm text-muted"
        >—</span>
      </template>
      <template #updatedAt-cell="{ row }">
        <span class="text-muted text-sm">{{ new Date(row.original.updatedAt).toLocaleString() }}</span>
      </template>
      <template #empty>
        <div class="text-center py-8 text-muted">
          No offers synced yet — pick a list above and hit "Sync now".
        </div>
      </template>
    </UTable>
  </div>
</template>
