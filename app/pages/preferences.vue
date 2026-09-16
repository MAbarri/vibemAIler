<script setup lang="ts">
definePageMeta({ layout: 'auth' })

const email = ref('')
const loading = ref(false)
const saving = ref(false)
const loaded = ref(false)
const unsubscribed = ref(false)
const reducedFrequency = ref(false)
const error = ref('')
const saved = ref(false)

async function lookup() {
  if (!email.value) return
  error.value = ''
  saved.value = false
  loading.value = true
  try {
    const res = await $fetch<{ unsubscribed: boolean, preferences: Record<string, unknown> }>('/api/public/subscriber', {
      query: { email: email.value }
    })
    unsubscribed.value = res.unsubscribed
    reducedFrequency.value = !!res.preferences?.reducedFrequency
    loaded.value = true
  } catch (err: any) {
    error.value = err?.data?.statusMessage || 'Could not look that email up'
  } finally {
    loading.value = false
  }
}

async function savePreferences() {
  error.value = ''
  saving.value = true
  saved.value = false
  try {
    await $fetch('/api/public/preferences', {
      method: 'POST',
      body: { email: email.value, preferences: { reducedFrequency: reducedFrequency.value } }
    })
    saved.value = true
  } catch (err: any) {
    error.value = err?.data?.statusMessage || 'Something went wrong, please try again'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UCard class="w-full max-w-sm">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon
          name="i-lucide-settings-2"
          class="size-6 text-primary"
        />
        <h1 class="text-lg font-semibold">
          Email preferences
        </h1>
      </div>
    </template>

    <div class="flex flex-col gap-4">
      <template v-if="!loaded">
        <p class="text-sm text-muted">
          Enter your email address to manage your preferences.
        </p>
        <UFormField label="Email address">
          <UInput
            v-model="email"
            type="email"
            autofocus
            placeholder="you@example.com"
            class="w-full"
            @keydown.enter="lookup"
          />
        </UFormField>
        <UAlert
          v-if="error"
          color="error"
          variant="soft"
          :title="error"
        />
        <UButton
          block
          :loading="loading"
          :disabled="!email"
          @click="lookup"
        >
          Continue
        </UButton>
      </template>

      <template v-else>
        <UAlert
          v-if="unsubscribed"
          color="warning"
          variant="soft"
          icon="i-lucide-mail-minus"
          title="You're currently unsubscribed"
          description="You can still set preferences below for if you ever resubscribe, but you won't receive emails while unsubscribed."
        />

        <div class="flex items-center justify-between gap-4">
          <div>
            <p class="font-medium text-sm">
              Only send me occasional emails
            </p>
            <p class="text-xs text-muted">
              Reduces how often we email you.
            </p>
          </div>
          <USwitch v-model="reducedFrequency" />
        </div>

        <UAlert
          v-if="error"
          color="error"
          variant="soft"
          :title="error"
        />
        <UAlert
          v-if="saved"
          color="success"
          variant="soft"
          title="Preferences saved"
        />

        <UButton
          block
          :loading="saving"
          @click="savePreferences"
        >
          Save preferences
        </UButton>

        <p class="text-xs text-muted text-center">
          Want out completely instead?
          <NuxtLink
            to="/unsubscribe"
            class="text-primary hover:underline"
          >
            Unsubscribe
          </NuxtLink>
        </p>
      </template>
    </div>
  </UCard>
</template>
