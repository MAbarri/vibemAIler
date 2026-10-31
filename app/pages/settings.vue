<script setup lang="ts">
interface SettingsData {
  namecheapApiUser: string
  namecheapApiKey: string
  namecheapUsername: string
  namecheapClientIp: string
  cloudflareApiToken: string
  cloudflareAccountId: string
  maxbountyEmail: string
  maxbountyPassword: string
  sinkApiToken: string
  sinkWorkerScriptName: string
  sinkWebhookSecret: string
  pmtaLicense: string
  dkimSelector: string
  dkimDomain: string
  dkimPrivateKey: string
}

const { data } = await useFetch<SettingsData>('/api/settings')
const toast = useToast()

const form = reactive<SettingsData>({
  namecheapApiUser: '',
  namecheapApiKey: '',
  namecheapUsername: '',
  namecheapClientIp: '',
  cloudflareApiToken: '',
  cloudflareAccountId: '',
  maxbountyEmail: '',
  maxbountyPassword: '',
  sinkApiToken: '',
  sinkWorkerScriptName: 'sink',
  sinkWebhookSecret: '',
  pmtaLicense: '',
  dkimSelector: '',
  dkimDomain: '',
  dkimPrivateKey: ''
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

const testingMaxBounty = ref(false)
async function testMaxBounty() {
  testingMaxBounty.value = true
  try {
    const res = await $fetch<{ ok: boolean, message: string }>('/api/settings/maxbounty-test', { method: 'POST' })
    toast.add({ title: res.ok ? 'Connection OK' : 'Connection failed', description: res.message, color: res.ok ? 'success' : 'error' })
  } catch (err: any) {
    toast.add({ title: 'Test failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    testingMaxBounty.value = false
  }
}

const testingSink = ref(false)
async function testSink() {
  testingSink.value = true
  try {
    const res = await $fetch<{ ok: boolean, message: string }>('/api/settings/sink-test', { method: 'POST' })
    toast.add({ title: res.ok ? 'Connection OK' : 'Connection failed', description: res.message, color: res.ok ? 'success' : 'error' })
  } catch (err: any) {
    toast.add({ title: 'Test failed', description: err?.data?.statusMessage, color: 'error' })
  } finally {
    testingSink.value = false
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
          page in the Cloudflare dashboard. If you use the "Link to Sink Shortener" button on
          a domain's page, the token also needs Workers Scripts:Edit / Workers Routes:Edit
          permission to bind Worker Custom Domains.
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

    <UCard>
      <template #header>
        <span class="font-medium">MaxBounty API</span>
      </template>
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Used to browse/sync affiliate offers, fetch tracking links, and pull performance
          reports on the Offers/Reports pages. These are your regular MaxBounty affiliate
          login credentials — the API token itself is fetched and cached automatically
          (it expires every 2 hours).
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField label="Email">
            <UInput
              v-model="form.maxbountyEmail"
              type="email"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Password">
            <UInput
              v-model="form.maxbountyPassword"
              type="password"
              class="w-full"
            />
          </UFormField>
        </div>
        <UButton
          class="self-start"
          variant="soft"
          color="neutral"
          icon="i-lucide-zap"
          :loading="testingMaxBounty"
          @click="testMaxBounty"
        >
          Test connection
        </UButton>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <span class="font-medium">Sink (Link Shortener)</span>
      </template>
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Used to shorten + cloak offer tracking links from the campaign editor via your own
          self-hosted Sink deployment. This token is the single <code>NUXT_SITE_TOKEN</code>
          secret for your whole Sink deployment — it works the same regardless of which bound
          domain is used. Manage the actual list of domains on the
          <NuxtLink
            to="/link-domains"
            class="text-primary hover:underline"
          >Link Domains</NuxtLink> page.
        </p>
        <UFormField
          label="API Token"
          class="max-w-md"
        >
          <UInput
            v-model="form.sinkApiToken"
            type="password"
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Worker script name"
          hint="Used by the Link to Sink Shortener button on a domain page to bind a Worker Custom Domain"
          class="max-w-md"
        >
          <UInput
            v-model="form.sinkWorkerScriptName"
            class="w-full font-mono"
            placeholder="sink"
          />
        </UFormField>
        <UFormField
          label="Webhook secret"
          hint="Must match the NUXT_WEBHOOK_SECRET (whsec_...) configured on your Sink deployment — used to verify link.clicked deliveries used for open/click tracking"
          class="max-w-md"
        >
          <UInput
            v-model="form.sinkWebhookSecret"
            type="password"
            class="w-full font-mono"
            placeholder="whsec_..."
          />
        </UFormField>
        <UButton
          class="self-start"
          variant="soft"
          color="neutral"
          icon="i-lucide-zap"
          :loading="testingSink"
          @click="testSink"
        >
          Test connection
        </UButton>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <span class="font-medium">PowerMTA License</span>
      </template>
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Pasted into <code>/etc/pmta/license</code> on every MTA server this app installs
          PowerMTA onto (see the <NuxtLink
            to="/mta-servers"
            class="text-primary hover:underline"
          >MTA Servers</NuxtLink> page). This should be your own PowerMTA license file
          contents from Port25/SparkPost — leaving it blank installs/runs PMTA unlicensed.
        </p>
        <UFormField label="License file contents">
          <UTextarea
            v-model="form.pmtaLicense"
            class="w-full font-mono"
            :rows="6"
            placeholder="product: PowerMTA&#10;version: ...&#10;licensee: ...&#10;serial: ...&#10;..."
          />
        </UFormField>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <span class="font-medium">DKIM signing (direct VMTAs)</span>
      </template>
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Signs outbound mail from every <strong>direct</strong>-type VMTA on every MTA server
          (see <NuxtLink
            to="/mta-servers"
            class="text-primary hover:underline"
          >MTA Servers</NuxtLink>) using one account-wide keypair — DKIM is per sending domain,
          not per IP, so the same key is reused everywhere. Paste the private key you already
          have a matching <code>&lt;selector&gt;._domainkey.&lt;domain&gt;</code> DNS TXT record
          published for — this does not generate a new keypair. Leave all three blank to render
          direct VMTAs without DKIM signing at all (PMTA just won't sign).
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField label="Selector">
            <UInput
              v-model="form.dkimSelector"
              class="w-full"
              placeholder="pmta1"
            />
          </UFormField>
          <UFormField label="Signing domain">
            <UInput
              v-model="form.dkimDomain"
              class="w-full"
              placeholder="marketing.amazonhomepicks.com"
            />
          </UFormField>
        </div>
        <UFormField label="Private key (PEM)">
          <UTextarea
            v-model="form.dkimPrivateKey"
            class="w-full font-mono"
            :rows="8"
            placeholder="-----BEGIN RSA PRIVATE KEY-----&#10;...&#10;-----END RSA PRIVATE KEY-----"
          />
        </UFormField>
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
