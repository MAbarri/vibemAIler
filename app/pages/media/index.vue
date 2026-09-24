<script setup lang="ts">
interface MediaRow {
  id: number
  filename: string
  originalName: string
  mimeType: string
  size: number
  createdAt: string
  url: string
  shortUrl: string | null
  linkDomainId: number | null
}

interface LinkDomainRow {
  id: number
  domain: string
  label: string | null
}

const search = ref('')
const { data: media, refresh, status } = await useFetch<MediaRow[]>('/api/media', {
  query: computed(() => (search.value.trim() ? { q: search.value.trim() } : {}))
})
const { data: linkDomains } = await useFetch<LinkDomainRow[]>('/api/link-domains')
const linkDomainOptions = computed(() => (linkDomains.value || []).map(d => ({ label: d.label ? `${d.domain} — ${d.label}` : d.domain, value: d.id })))
const toast = useToast()
function apiErrorMessage(err: unknown): string | undefined {
  return (err as { data?: { statusMessage?: string } } | undefined)?.data?.statusMessage
}

const fileInputRef = useTemplateRef('fileInputRef')
const uploading = ref(false)

function openFilePicker() {
  fileInputRef.value?.click()
}

async function onFilesSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (!files?.length) return

  uploading.value = true
  try {
    for (const file of Array.from(files)) {
      const formData = new FormData()
      formData.append('file', file)
      await $fetch('/api/media/upload', { method: 'POST', body: formData })
    }
    toast.add({ title: files.length > 1 ? `${files.length} images uploaded` : 'Image uploaded', color: 'success' })
    await refresh()
  } catch (err) {
    toast.add({ title: 'Upload failed', description: apiErrorMessage(err), color: 'error' })
  } finally {
    uploading.value = false
    input.value = ''
  }
}

async function copyUrl(url: string) {
  try {
    await navigator.clipboard.writeText(url)
    toast.add({ title: 'URL copied', color: 'success' })
  } catch {
    toast.add({ title: 'Failed to copy', description: url, color: 'error' })
  }
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const deleteTarget = ref<MediaRow | null>(null)
async function confirmDelete() {
  if (!deleteTarget.value) return
  try {
    await $fetch(`/api/media/${deleteTarget.value.id}`, { method: 'DELETE' })
    toast.add({ title: 'Image deleted', color: 'success' })
    await refresh()
  } catch (err) {
    toast.add({ title: 'Failed to delete', description: apiErrorMessage(err), color: 'error' })
  } finally {
    deleteTarget.value = null
  }
}

// ---------- Shorten link (Sink) ----------
const shortenTarget = ref<MediaRow | null>(null)
const shortenLinkDomainId = ref<number | null>(null)
const shortenCloaking = ref(true)
const shortening = ref(false)

function openShortenModal(m: MediaRow) {
  shortenTarget.value = m
  shortenLinkDomainId.value = m.linkDomainId ?? linkDomainOptions.value[0]?.value ?? null
  shortenCloaking.value = true
}

async function confirmShorten() {
  if (!shortenTarget.value || !shortenLinkDomainId.value) return
  shortening.value = true
  try {
    await $fetch(`/api/media/${shortenTarget.value.id}/shorten`, {
      method: 'POST',
      body: { linkDomainId: shortenLinkDomainId.value, cloaking: shortenCloaking.value }
    })
    toast.add({ title: 'Short link generated', color: 'success' })
    shortenTarget.value = null
    await refresh()
  } catch (err) {
    toast.add({ title: 'Failed to generate short link', description: apiErrorMessage(err), color: 'error' })
  } finally {
    shortening.value = false
  }
}

async function removeShortLink(m: MediaRow) {
  try {
    await $fetch(`/api/media/${m.id}/shorten`, { method: 'DELETE' })
    toast.add({ title: 'Short link removed', color: 'success' })
    await refresh()
  } catch (err) {
    toast.add({ title: 'Failed to remove short link', description: apiErrorMessage(err), color: 'error' })
  }
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between gap-4">
      <h1 class="text-2xl font-semibold">
        Media
      </h1>
      <div class="flex items-center gap-2">
        <UInput
          v-model="search"
          icon="i-lucide-search"
          placeholder="Search by filename..."
          class="w-64"
        />
        <input
          ref="fileInputRef"
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          class="hidden"
          @change="onFilesSelected"
        >
        <UButton
          icon="i-lucide-upload"
          :loading="uploading"
          @click="openFilePicker"
        >
          Upload images
        </UButton>
      </div>
    </div>

    <div
      v-if="status === 'success' && !media?.length"
      class="text-center py-12 text-muted border border-dashed border-default rounded-lg"
    >
      No images yet. Upload one to get started.
    </div>

    <div
      v-else
      class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4"
    >
      <div
        v-for="m in media"
        :key="m.id"
        class="flex flex-col gap-2 border border-default rounded-lg overflow-hidden"
      >
        <div class="aspect-square bg-elevated flex items-center justify-center overflow-hidden">
          <img
            :src="m.url"
            :alt="m.originalName"
            class="w-full h-full object-cover"
          >
        </div>
        <div class="px-2 pb-2 flex flex-col gap-1.5">
          <span
            class="text-xs font-medium truncate"
            :title="m.originalName"
          >
            {{ m.originalName }}
          </span>
          <span class="text-xs text-muted">{{ formatSize(m.size) }} · {{ new Date(m.createdAt).toLocaleDateString() }}</span>

          <div
            v-if="m.shortUrl"
            class="flex items-center gap-1 rounded-md border border-default bg-elevated/50 px-1.5 py-1"
          >
            <span class="text-xs font-mono truncate flex-1">{{ m.shortUrl }}</span>
            <UButton
              icon="i-lucide-copy"
              variant="ghost"
              color="neutral"
              size="xs"
              @click="copyUrl(m.shortUrl)"
            />
            <UButton
              icon="i-lucide-x"
              variant="ghost"
              color="error"
              size="xs"
              @click="removeShortLink(m)"
            />
          </div>

          <div class="flex justify-end gap-1">
            <UButton
              :icon="m.shortUrl ? 'i-lucide-refresh-cw' : 'i-lucide-link'"
              variant="ghost"
              color="neutral"
              size="xs"
              :title="m.shortUrl ? 'Refresh short link' : 'Shorten link'"
              @click="openShortenModal(m)"
            />
            <UButton
              icon="i-lucide-copy"
              variant="ghost"
              color="neutral"
              size="xs"
              title="Copy public URL"
              @click="copyUrl(m.url)"
            />
            <UButton
              icon="i-lucide-trash-2"
              variant="ghost"
              color="error"
              size="xs"
              @click="deleteTarget = m"
            />
          </div>
        </div>
      </div>
    </div>

    <UModal
      :open="!!deleteTarget"
      title="Delete image?"
      @update:open="(v) => { if (!v) deleteTarget = null }"
    >
      <template #body>
        <p>
          This will permanently delete "<strong>{{ deleteTarget?.originalName }}</strong>". Any campaigns
          already referencing its URL will show a broken image. This cannot be undone.
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="deleteTarget = null"
          >
            Cancel
          </UButton>
          <UButton
            color="error"
            @click="confirmDelete"
          >
            Delete
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!shortenTarget"
      :title="shortenTarget?.shortUrl ? 'Refresh short link' : 'Shorten link'"
      @update:open="(v) => { if (!v) shortenTarget = null }"
    >
      <template #body>
        <div class="flex flex-col gap-4">
          <p class="text-sm text-muted">
            Generates a Sink-shortened link pointing at "<strong>{{ shortenTarget?.originalName }}</strong>"'s
            public URL — useful for embedding a shorter/cloaked link instead of the raw one.
          </p>
          <UFormField label="Link domain">
            <USelectMenu
              :model-value="shortenLinkDomainId ?? undefined"
              :items="linkDomainOptions"
              value-key="value"
              class="w-full"
              placeholder="Select a domain"
              @update:model-value="(v) => (shortenLinkDomainId = v ?? null)"
            />
            <p
              v-if="linkDomainOptions.length === 0"
              class="text-xs text-muted mt-1.5"
            >
              No link domains yet. <NuxtLink
                to="/link-domains"
                class="text-primary hover:underline"
              >Add one</NuxtLink> first.
            </p>
          </UFormField>
          <UFormField
            label="Cloaking"
            hint="Serves the image inline behind the short link instead of redirecting — disable to do a plain redirect instead"
          >
            <USwitch v-model="shortenCloaking" />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="shortenTarget = null"
          >
            Cancel
          </UButton>
          <UButton
            :loading="shortening"
            :disabled="!shortenLinkDomainId"
            @click="confirmShorten"
          >
            Generate
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
