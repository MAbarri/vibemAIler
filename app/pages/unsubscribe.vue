<script setup lang="ts">
definePageMeta({ layout: 'auth' })

const email = ref('')
const loading = ref(false)
const checked = ref(false)
const unsubscribed = ref(false)
const error = ref('')

async function checkStatus() {
  if (!email.value) return
  error.value = ''
  loading.value = true
  try {
    const res = await $fetch<{ unsubscribed: boolean }>('/api/public/subscriber', {
      query: { email: email.value }
    })
    unsubscribed.value = res.unsubscribed
    checked.value = true
  } catch (err: any) {
    error.value = err?.data?.statusMessage || 'Could not look that email up'
  } finally {
    loading.value = false
  }
}

async function unsubscribe() {
  error.value = ''
  loading.value = true
  try {
    await $fetch('/api/public/unsubscribe', { method: 'POST', body: { email: email.value } })
    unsubscribed.value = true
  } catch (err: any) {
    error.value = err?.data?.statusMessage || 'Something went wrong, please try again'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <UCard class="w-full max-w-sm">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon
          name="i-lucide-mail-minus"
          class="size-6 text-primary"
        />
        <h1 class="text-lg font-semibold">
          Unsubscribe
        </h1>
      </div>
    </template>

    <div
      v-if="unsubscribed"
      class="flex flex-col gap-4"
    >
      <UAlert
        color="success"
        variant="soft"
        icon="i-lucide-check"
        title="You're unsubscribed"
        description="You won't receive any more emails from us at this address."
      />
      <p class="text-sm text-muted">
        Changed your mind, or want to adjust what you receive instead?
        <NuxtLink
          to="/preferences"
          class="text-primary hover:underline"
        >
          Manage preferences
        </NuxtLink>
      </p>
    </div>

    <form
      v-else
      class="flex flex-col gap-4"
      @submit.prevent="checked ? unsubscribe() : checkStatus()"
    >
      <p class="text-sm text-muted">
        Enter your email address to unsubscribe from future emails.
      </p>

      <UFormField label="Email address">
        <UInput
          v-model="email"
          type="email"
          autofocus
          placeholder="you@example.com"
          class="w-full"
        />
      </UFormField>

      <UAlert
        v-if="error"
        color="error"
        variant="soft"
        :title="error"
      />

      <UButton
        type="submit"
        block
        :loading="loading"
        :disabled="!email"
      >
        {{ checked ? 'Confirm unsubscribe' : 'Continue' }}
      </UButton>

      <p class="text-xs text-muted text-center">
        Only want to change what you receive instead of unsubscribing entirely?
        <NuxtLink
          to="/preferences"
          class="text-primary hover:underline"
        >
          Manage preferences
        </NuxtLink>
      </p>
    </form>
  </UCard>
</template>
