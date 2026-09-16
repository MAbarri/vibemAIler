<script setup lang="ts">
interface SettingsData {
  namecheapApiUser: string
  namecheapApiKey: string
  namecheapUsername: string
  namecheapClientIp: string
  cloudflareApiToken: string
  cloudflareAccountId: string
}

const { data } = await useFetch<SettingsData>('/api/settings')
const toast = useToast()

const form = reactive<SettingsData>({
  namecheapApiUser: '',
  namecheapApiKey: '',
  namecheapUsername: '',
  namecheapClientIp: '',
  cloudflareApiToken: '',
  cloudflareAccountId: ''
})

watch(data, (d) => {
  if (!d) return
  Object.assign(form, d)
}, { immediate: true })

const saving = ref(false)
async function save() {
  saving.value = true
  try {
    await $fetch('/api/settings', { method: 'PUT', body: form })
    toast.add({ title: 'Settings saved', color: 'success' })
  } catch (err: any) {
    toast.add({ title: 'Save failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <h1 class="text-2xl font-semibold">
      Settings
    </h1>

    <UCard>
      <template #header>
        <span class="font-medium">Namecheap API</span>
      </template>
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Used to look up domain info and switch nameservers to Cloudflare. The Client IP must be
          whitelisted under API access in your Namecheap account, and will need updating if this
          app's outbound IP ever changes (e.g. moving from local to a VPS).
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField label="API User">
            <UInput
              v-model="form.namecheapApiUser"
              class="w-full"
            />
          </UFormField>
          <UFormField label="API Key">
            <UInput
              v-model="form.namecheapApiKey"
              type="password"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Username">
            <UInput
              v-model="form.namecheapUsername"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Client IP">
            <UInput
              v-model="form.namecheapClientIp"
              class="w-full font-mono"
              placeholder="e.g. 203.0.113.10"
            />
          </UFormField>
        </div>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <span class="font-medium">Cloudflare API</span>
      </template>
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Used to create zones and manage DNS records. The API Token needs Zone:Edit and
          DNS:Edit permissions on your account. Account ID is found on any domain's overview
          page in the Cloudflare dashboard.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField label="API Token">
            <UInput
              v-model="form.cloudflareApiToken"
              type="password"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Account ID">
            <UInput
              v-model="form.cloudflareAccountId"
              class="w-full font-mono"
            />
          </UFormField>
        </div>
      </div>
    </UCard>

    <UButton
      class="self-start"
      :loading="saving"
      @click="save"
    >
      Save settings
    </UButton>
  </div>
</template>
