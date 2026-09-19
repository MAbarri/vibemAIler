<script setup lang="ts">
interface DnsRecordRow {
  id: number
  type: string
  name: string
  content: string
  ttl: number
  priority: number | null
  proxied: boolean
  cloudflareRecordId: string | null
  publishStatus: string
  publishError: string | null
  lastPublishedAt: string | null
}

interface DomainDetail {
  id: number
  name: string
  provider: string
  description: string | null
  cloudflareZoneId: string | null
  cloudflareNameservers: string[] | null
  moveStatus: string
  moveError: string | null
  lastCheckedAt: string | null
  dnsRecords: DnsRecordRow[]
}

const route = useRoute()
const id = computed(() => Number(route.params.id))
const toast = useToast()

const { data: domain, refresh } = await useFetch<DomainDetail>(() => `/api/domains/${id.value}`)

const moveStatusColor: Record<string, string> = {
  not_started: 'neutral',
  pending: 'warning',
  active: 'success',
  error: 'error'
}

// ---------- Domain info (description/provider) ----------

const providerOptions = [
  { label: 'Namecheap', value: 'namecheap' },
  { label: 'Other / manual', value: 'other' }
]

const infoForm = reactive({ provider: 'namecheap', description: '' })
watch(domain, (d) => {
  if (!d) return
  infoForm.provider = d.provider
  infoForm.description = d.description || ''
}, { immediate: true })

const savingInfo = ref(false)
async function saveInfo() {
  savingInfo.value = true
  try {
    await $fetch(`/api/domains/${id.value}`, {
      method: 'PATCH',
      body: { provider: infoForm.provider, description: infoForm.description }
    })
    toast.add({ title: 'Saved', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    savingInfo.value = false
  }
}

// ---------- Live DNS setup info ----------

const liveNameservers = ref<string[]>([])
const nsLookupError = ref('')
const nsLookupLoading = ref(false)
async function lookupNameservers() {
  nsLookupLoading.value = true
  nsLookupError.value = ''
  try {
    const res = await $fetch<{ nameservers: string[], error?: string }>(`/api/domains/${id.value}/ns-lookup`)
    liveNameservers.value = res.nameservers
    if (res.error) nsLookupError.value = res.error
  } catch (err: any) {
    nsLookupError.value = err?.data?.statusMessage || 'Lookup failed'
  } finally {
    nsLookupLoading.value = false
  }
}

interface NamecheapInfo { status: string, created?: string, expires?: string, isUsingOurDns: boolean, nameservers: string[] }
const namecheapInfo = ref<NamecheapInfo | null>(null)
const namecheapInfoError = ref('')
const namecheapInfoLoading = ref(false)
async function lookupNamecheapInfo() {
  if (domain.value?.provider !== 'namecheap') return
  namecheapInfoLoading.value = true
  namecheapInfoError.value = ''
  try {
    namecheapInfo.value = await $fetch<NamecheapInfo>(`/api/domains/${id.value}/namecheap-info`)
  } catch (err: any) {
    namecheapInfoError.value = err?.data?.statusMessage || 'Could not fetch Namecheap info'
  } finally {
    namecheapInfoLoading.value = false
  }
}

onMounted(() => {
  lookupNameservers()
  lookupNamecheapInfo()
})

// ---------- Move to Cloudflare ----------

const moving = ref(false)
async function moveToCloudflare() {
  moving.value = true
  try {
    const res = await $fetch<{ publishedRecords: number }>(`/api/domains/${id.value}/move-to-cloudflare`, { method: 'POST' })
    toast.add({
      title: 'Zone created — nameservers updated on Namecheap',
      description: res.publishedRecords ? `${res.publishedRecords} DNS record(s) published to the new zone first` : undefined,
      color: 'success'
    })
    await refresh()
    await lookupNameservers()
  } catch (err: any) {
    toast.add({ title: 'Move to Cloudflare failed', description: err?.data?.statusMessage, color: 'error' })
    await refresh()
  } finally {
    moving.value = false
  }
}

const checking = ref(false)
async function checkStatus() {
  checking.value = true
  try {
    const res = await $fetch<{ moveStatus: string }>(`/api/domains/${id.value}/check-move-status`, { method: 'POST' })
    toast.add({
      title: res.moveStatus === 'active' ? 'Nameservers have moved to Cloudflare' : 'Still pending',
      color: res.moveStatus === 'active' ? 'success' : 'warning'
    })
    await refresh()
    await lookupNameservers()
  } catch (err: any) {
    toast.add({ title: 'Check failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    checking.value = false
  }
}

// ---------- DNS records ----------

const recordTypeOptions = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'SRV', 'CAA'].map(t => ({ label: t, value: t }))

const recordModalOpen = ref(false)
const editingRecord = ref<DnsRecordRow | null>(null)
const recordForm = reactive({ type: 'A', name: '', content: '', ttl: 3600, priority: 10, proxied: false })
const savingRecord = ref(false)

function openAddRecord() {
  editingRecord.value = null
  recordForm.type = 'A'
  recordForm.name = ''
  recordForm.content = ''
  recordForm.ttl = 3600
  recordForm.priority = 10
  recordForm.proxied = false
  recordModalOpen.value = true
}

function openEditRecord(record: DnsRecordRow) {
  editingRecord.value = record
  recordForm.type = record.type
  recordForm.name = record.name
  recordForm.content = record.content
  recordForm.ttl = record.ttl
  recordForm.priority = record.priority ?? 10
  recordForm.proxied = record.proxied
  recordModalOpen.value = true
}

async function saveRecord() {
  if (!recordForm.name.trim() || !recordForm.content.trim()) return
  savingRecord.value = true
  try {
    const body = {
      type: recordForm.type,
      name: recordForm.name,
      content: recordForm.content,
      ttl: recordForm.ttl,
      priority: recordForm.priority,
      proxied: recordForm.proxied
    }
    if (editingRecord.value) {
      await $fetch(`/api/domains/${id.value}/dns-records/${editingRecord.value.id}`, { method: 'PATCH', body })
      toast.add({ title: 'Record updated', color: 'success' })
    } else {
      await $fetch(`/api/domains/${id.value}/dns-records`, { method: 'POST', body })
      toast.add({ title: 'Record added', color: 'success' })
    }
    recordModalOpen.value = false
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    savingRecord.value = false
  }
}

const deleteRecordTarget = ref<DnsRecordRow | null>(null)
async function confirmDeleteRecord() {
  if (!deleteRecordTarget.value) return
  try {
    await $fetch(`/api/domains/${id.value}/dns-records/${deleteRecordTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Record deleted', color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Failed to delete', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    deleteRecordTarget.value = null
  }
}

const publishingRecordId = ref<number | null>(null)
async function publishRecord(record: DnsRecordRow) {
  publishingRecordId.value = record.id
  try {
    const updated = await $fetch<DnsRecordRow>(`/api/domains/${id.value}/dns-records/${record.id}/publish`, { method: 'POST' })
    if (updated.publishStatus === 'error') {
      toast.add({ title: 'Publish failed', description: updated.publishError || undefined, color: 'error' })
    } else {
      toast.add({ title: 'Published to Cloudflare', color: 'success' })
    }
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Publish failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    publishingRecordId.value = null
  }
}

const publishingAll = ref(false)
async function publishAll() {
  publishingAll.value = true
  try {
    const res = await $fetch<{ published: number, failed: number }>(`/api/domains/${id.value}/dns-records/publish-all`, { method: 'POST' })
    toast.add({
      title: `Published ${res.published} record${res.published === 1 ? '' : 's'}`,
      description: res.failed ? `${res.failed} failed — check their status` : undefined,
      color: res.failed ? 'warning' : 'success'
    })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Publish all failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    publishingAll.value = false
  }
}

const importing = ref(false)
async function importFromCloudflare() {
  importing.value = true
  try {
    const res = await $fetch<{ imported: number, updated: number }>(`/api/domains/${id.value}/dns-records/import`, { method: 'POST' })
    toast.add({ title: `Imported ${res.imported} new, updated ${res.updated} existing`, color: 'success' })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Import failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    importing.value = false
  }
}

const scanning = ref(false)
async function scanDns() {
  scanning.value = true
  try {
    const res = await $fetch<{ found: number, added: number, skipped: number }>(`/api/domains/${id.value}/dns-records/scan`, { method: 'POST' })
    toast.add({
      title: `Scan found ${res.found} record(s)`,
      description: `${res.added} added as drafts below${res.skipped ? `, ${res.skipped} already tracked` : ''} — review before moving to Cloudflare`,
      color: 'success'
    })
    await refresh()
  } catch (err: any) {
    toast.add({ title: 'Scan failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    scanning.value = false
  }
}

// ---------- Link to Sink Shortener ----------

const linkSinkModalOpen = ref(false)
const linkSinkSubdomain = ref('')
const linkingSink = ref(false)

const linkSinkPreview = computed(() => {
  const sub = linkSinkSubdomain.value.trim().toLowerCase()
  if (!sub || !domain.value) return ''
  return `${sub}.${domain.value.name}`
})

function openLinkSinkModal() {
  linkSinkSubdomain.value = ''
  linkSinkModalOpen.value = true
}

async function confirmLinkSink() {
  if (!linkSinkSubdomain.value.trim()) return
  linkingSink.value = true
  try {
    const created = await $fetch<{ domain: string }>(`/api/domains/${id.value}/link-to-sink`, {
      method: 'POST',
      body: { subdomain: linkSinkSubdomain.value.trim() }
    })
    toast.add({
      title: 'Linked to Sink Shortener',
      description: `"${created.domain}" was added to your Link Domains list`,
      color: 'success'
    })
    linkSinkModalOpen.value = false
  } catch (err: any) {
    toast.add({ title: 'Failed to link', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    linkingSink.value = false
  }
}

const publishStatusColor: Record<string, string> = { draft: 'neutral', published: 'success', error: 'error' }
</script>

<template>
  <div
    v-if="domain"
    class="flex flex-col gap-6"
  >
    <div class="flex items-center gap-2">
      <UButton
        icon="i-lucide-arrow-left"
        variant="ghost"
        color="neutral"
        to="/domains"
      />
      <h1 class="text-2xl font-semibold flex-1">
        {{ domain.name }}
      </h1>
      <UBadge
        :color="(moveStatusColor[domain.moveStatus] as any) || 'neutral'"
        variant="subtle"
        size="lg"
      >
        {{ domain.moveStatus.replace('_', ' ') }}
      </UBadge>
    </div>

    <!-- Domain info -->
    <UCard>
      <template #header>
        <span class="font-medium">Domain info</span>
      </template>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <UFormField label="Provider">
          <USelectMenu
            v-model="infoForm.provider"
            :items="providerOptions"
            value-key="value"
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Description"
          hint="optional"
        >
          <UInput
            v-model="infoForm.description"
            class="w-full"
          />
        </UFormField>
      </div>
      <UButton
        class="mt-4"
        :loading="savingInfo"
        @click="saveInfo"
      >
        Save
      </UButton>
    </UCard>

    <!-- DNS setup -->
    <UCard>
      <template #header>
        <span class="font-medium">DNS setup</span>
      </template>
      <div class="flex flex-col gap-4">
        <div>
          <p class="text-sm font-medium mb-1">
            Current nameservers (live lookup)
          </p>
          <div
            v-if="nsLookupLoading"
            class="text-sm text-muted"
          >
            Looking up...
          </div>
          <ul
            v-else-if="liveNameservers.length"
            class="text-sm font-mono text-muted list-disc list-inside"
          >
            <li
              v-for="ns in liveNameservers"
              :key="ns"
            >
              {{ ns }}
            </li>
          </ul>
          <p
            v-else
            class="text-sm text-muted"
          >
            {{ nsLookupError || 'No nameservers found' }}
          </p>
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-refresh-cw"
            class="mt-1"
            @click="lookupNameservers"
          >
            Refresh
          </UButton>
        </div>

        <div v-if="domain.provider === 'namecheap'">
          <p class="text-sm font-medium mb-1">
            Namecheap registration info
          </p>
          <div
            v-if="namecheapInfoLoading"
            class="text-sm text-muted"
          >
            Loading...
          </div>
          <div
            v-else-if="namecheapInfo"
            class="text-sm text-muted flex flex-col gap-0.5"
          >
            <span>Status: {{ namecheapInfo.status }}</span>
            <span v-if="namecheapInfo.created">Registered: {{ namecheapInfo.created }}</span>
            <span v-if="namecheapInfo.expires">Expires: {{ namecheapInfo.expires }}</span>
            <span>Using Namecheap DNS: {{ namecheapInfo.isUsingOurDns ? 'yes' : 'no' }}</span>
          </div>
          <UAlert
            v-else-if="namecheapInfoError"
            color="neutral"
            variant="subtle"
            :description="namecheapInfoError"
            class="mt-1"
          />
        </div>

        <div
          v-if="domain.cloudflareNameservers?.length"
          class="rounded-md bg-elevated/50 p-3"
        >
          <p class="text-sm font-medium mb-1">
            Cloudflare-assigned nameservers
          </p>
          <ul class="text-sm font-mono text-muted list-disc list-inside">
            <li
              v-for="ns in domain.cloudflareNameservers"
              :key="ns"
            >
              {{ ns }}
            </li>
          </ul>
          <p
            v-if="domain.lastCheckedAt"
            class="text-xs text-muted mt-1"
          >
            Last checked {{ new Date(domain.lastCheckedAt).toLocaleString() }}
          </p>
        </div>

        <UAlert
          v-if="domain.moveStatus === 'error' && domain.moveError"
          color="error"
          variant="subtle"
          title="Last attempt failed"
          :description="domain.moveError"
        />

        <div class="flex gap-2">
          <UButton
            v-if="domain.moveStatus === 'not_started' || domain.moveStatus === 'error'"
            icon="i-lucide-arrow-right-left"
            :loading="moving"
            @click="moveToCloudflare"
          >
            Move to Cloudflare
          </UButton>
          <UButton
            v-if="domain.cloudflareZoneId"
            variant="soft"
            color="neutral"
            icon="i-lucide-refresh-cw"
            :loading="checking"
            @click="checkStatus"
          >
            Check status
          </UButton>
          <UButton
            variant="soft"
            icon="i-lucide-link"
            :disabled="domain.moveStatus !== 'active'"
            @click="openLinkSinkModal"
          >
            Link to Sink Shortener
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- DNS records -->
    <UCard>
      <template #header>
        <div class="flex items-center justify-between">
          <span class="font-medium">DNS records</span>
          <div class="flex gap-2">
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-lucide-search"
              :loading="scanning"
              @click="scanDns"
            >
              Scan DNS
            </UButton>
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              :disabled="!domain.cloudflareZoneId"
              :loading="importing"
              @click="importFromCloudflare"
            >
              Import from Cloudflare
            </UButton>
            <UButton
              size="xs"
              variant="soft"
              :disabled="!domain.cloudflareZoneId"
              :loading="publishingAll"
              @click="publishAll"
            >
              Publish all
            </UButton>
            <UButton
              size="xs"
              icon="i-lucide-plus"
              @click="openAddRecord"
            >
              Add record
            </UButton>
          </div>
        </div>
      </template>

      <p
        v-if="!domain.cloudflareZoneId"
        class="text-sm text-muted mb-4"
      >
        Recommended: click <strong>Scan DNS</strong> to auto-detect your domain's current records
        (best-effort — root A/AAAA/MX/TXT, common subdomains, DMARC, common DKIM selectors),
        review/edit them below, then click <strong>Move to Cloudflare</strong> — it publishes
        every record here to the new zone first, and only switches nameservers once all of them
        are confirmed live.
      </p>

      <div
        v-if="domain.dnsRecords.length"
        class="overflow-x-auto"
      >
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-muted border-b border-default">
              <th class="py-2 pr-4 font-medium">
                Type
              </th>
              <th class="py-2 pr-4 font-medium">
                Name
              </th>
              <th class="py-2 pr-4 font-medium">
                Content
              </th>
              <th class="py-2 pr-4 font-medium">
                TTL
              </th>
              <th class="py-2 pr-4 font-medium">
                Proxied
              </th>
              <th class="py-2 pr-4 font-medium">
                Status
              </th>
              <th class="py-2 font-medium text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in domain.dnsRecords"
              :key="r.id"
              class="border-b border-default last:border-0"
            >
              <td class="py-2 pr-4 font-mono">
                {{ r.type }}
              </td>
              <td class="py-2 pr-4 font-mono">
                {{ r.name }}
              </td>
              <td class="py-2 pr-4 font-mono truncate max-w-xs">
                {{ r.content }}
              </td>
              <td class="py-2 pr-4">
                {{ r.ttl }}
              </td>
              <td class="py-2 pr-4">
                {{ r.proxied ? 'yes' : 'no' }}
              </td>
              <td class="py-2 pr-4">
                <UBadge
                  :color="(publishStatusColor[r.publishStatus] as any) || 'neutral'"
                  variant="subtle"
                  size="sm"
                  :title="r.publishError || undefined"
                >
                  {{ r.publishStatus }}
                </UBadge>
              </td>
              <td class="py-2">
                <div class="flex justify-end gap-1">
                  <UButton
                    icon="i-lucide-upload"
                    variant="ghost"
                    color="primary"
                    size="xs"
                    :disabled="!domain.cloudflareZoneId || r.publishStatus === 'published'"
                    :loading="publishingRecordId === r.id"
                    @click="publishRecord(r)"
                  />
                  <UButton
                    icon="i-lucide-pencil"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                    @click="openEditRecord(r)"
                  />
                  <UButton
                    icon="i-lucide-trash-2"
                    variant="ghost"
                    color="error"
                    size="xs"
                    @click="deleteRecordTarget = r"
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-else
        class="text-sm text-muted"
      >
        No DNS records yet.
      </p>
    </UCard>

    <UModal
      v-model:open="recordModalOpen"
      :title="editingRecord ? 'Edit DNS record' : 'Add DNS record'"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <div class="grid grid-cols-2 gap-4">
            <UFormField label="Type">
              <USelectMenu
                v-model="recordForm.type"
                :items="recordTypeOptions"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField
              label="TTL"
              hint="seconds"
            >
              <UInput
                v-model.number="recordForm.ttl"
                type="number"
                min="1"
                class="w-full"
              />
            </UFormField>
          </div>
          <UFormField
            label="Name"
            hint='Use "@" for the root domain'
          >
            <UInput
              v-model="recordForm.name"
              class="w-full font-mono"
              placeholder="@, www, mail..."
            />
          </UFormField>
          <UFormField label="Content">
            <UInput
              v-model="recordForm.content"
              class="w-full font-mono"
              placeholder="e.g. 192.0.2.1"
            />
          </UFormField>
          <UFormField
            v-if="recordForm.type === 'MX'"
            label="Priority"
          >
            <UInput
              v-model.number="recordForm.priority"
              type="number"
              min="0"
              class="w-full"
            />
          </UFormField>
          <UFormField
            v-if="['A', 'AAAA', 'CNAME'].includes(recordForm.type)"
            label="Proxied"
            hint="Cloudflare orange-cloud proxying"
          >
            <USwitch v-model="recordForm.proxied" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="recordModalOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            :loading="savingRecord"
            @click="saveRecord"
          >
            {{ editingRecord ? 'Save' : 'Add' }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!deleteRecordTarget"
      title="Delete DNS record?"
      @update:open="(v) => { if (!v) deleteRecordTarget = null }"
    >
      <template #body>
        <p>
          This will delete the <strong>{{ deleteRecordTarget?.type }} {{ deleteRecordTarget?.name }}</strong>
          record locally, and from Cloudflare too if it was already published there.
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="deleteRecordTarget = null"
          >
            Cancel
          </UButton>
          <UButton
            color="error"
            @click="confirmDeleteRecord"
          >
            Delete
          </UButton>
        </div>
      </template>
    </UModal>
    <UModal
      v-model:open="linkSinkModalOpen"
      title="Link to Sink Shortener"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-muted">
            Enter the subdomain to bind to your Sink Worker as a Cloudflare Worker Custom Domain.
            Cloudflare will provision the DNS record automatically — nothing else needs to be
            configured. On success, it's added to your Link Domains list.
          </p>
          <UFormField
            label="Subdomain"
            hint="dots allowed, e.g. promo or go.promo"
          >
            <UInput
              v-model="linkSinkSubdomain"
              class="w-full font-mono"
              placeholder="promo"
            />
          </UFormField>
          <p
            v-if="linkSinkPreview"
            class="text-sm text-muted"
          >
            This will bind: <span class="font-mono font-medium">{{ linkSinkPreview }}</span>
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="linkSinkModalOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            :loading="linkingSink"
            :disabled="!linkSinkSubdomain.trim()"
            @click="confirmLinkSink"
          >
            Link
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
