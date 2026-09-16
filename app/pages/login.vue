<script setup lang="ts">
definePageMeta({ layout: 'auth' })

const username = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)

const { fetch: refreshSession } = useUserSession()

async function submit() {
  error.value = ''
  loading.value = true
  try {
    await $fetch('/api/auth/login', {
      method: 'POST',
      body: { username: username.value, password: password.value }
    })
    await refreshSession()
    await navigateTo('/')
  } catch (err: any) {
    error.value = err?.data?.statusMessage || 'Login failed'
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
          name="i-lucide-mail-check"
          class="size-6 text-primary"
        />
        <h1 class="text-lg font-semibold">
          vibemAIler
        </h1>
      </div>
    </template>

    <form
      class="flex flex-col gap-4"
      @submit.prevent="submit"
    >
      <UFormField label="Username">
        <UInput
          v-model="username"
          autofocus
          class="w-full"
        />
      </UFormField>

      <UFormField label="Password">
        <UInput
          v-model="password"
          type="password"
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
      >
        Sign in
      </UButton>
    </form>
  </UCard>
</template>
